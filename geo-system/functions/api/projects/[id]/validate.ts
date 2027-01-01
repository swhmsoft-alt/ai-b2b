/**
 * /api/projects/:id/validate
 * 实时校验（读接口公开）：Zod 字段校验 + 断链检测 + DAG 断点 + ECS + ACVI。
 * 算法全部来自 src/lib/geo-algorithms.ts（纯函数，唯一真源），本文件不做任何评分重写。
 *
 * 空数据铁律：records = 0 时 healthy 恒为 false（空输入返回的 0 值不代表健康）。
 */
import {
  computeAcvi,
  detectBreakpoints,
  scoreEvidences,
} from '../../../../src/lib/geo-algorithms.ts';
import { MODULE_KEYS, MODULE_SCHEMAS, type ModuleKey } from '../../../../src/lib/schemas.ts';
import { RULES } from '../../../../src/lib/validate-rules.ts';
import {
  dbOf,
  handle,
  json,
  requireProject,
  serializeRecord,
  type ApiContext,
  type ModuleRecordRow,
} from '../../_lib.ts';
import type { Row } from '../../../../src/lib/loader.ts';

type ModuleStatus = 'ok' | 'unconfigured' | 'invalid' | 'broken-ref' | 'gap';

interface ModuleStat {
  key: ModuleKey;
  count: number;
  status: ModuleStatus;
  invalid: number;
  brokenRefs: number;
  breakpoints: number;
}

const parsePayload = (row: ModuleRecordRow): Row => serializeRecord(row) as Row;

export async function onRequestGet(context: ApiContext): Promise<Response> {
  return handle(async () => {
    const db = dbOf(context.env);
    const projectId = String(context.params?.id ?? '');
    await requireProject(db, projectId);

    const { results } = await db
      .prepare('SELECT * FROM module_records WHERE project_id = ?1')
      .bind(projectId)
      .all<ModuleRecordRow>();
    const rows = results ?? [];

    const rowsByModule: Record<string, Row[]> = {};
    for (const key of MODULE_KEYS) rowsByModule[key] = [];
    for (const row of rows) {
      if (!rowsByModule[row.module_id]) rowsByModule[row.module_id] = [];
      rowsByModule[row.module_id].push(parsePayload(row));
    }
    const totalRecords = rows.length;

    /* 1) 字段校验：与写入时同一份 Zod schema */
    const schemaErrors: { moduleId: string; id: string; issues: { path: string; message: string }[] }[] = [];
    const invalidByModule: Record<string, number> = {};
    for (const key of MODULE_KEYS) {
      for (const row of rowsByModule[key]) {
        const parsed = MODULE_SCHEMAS[key].safeParse(row);
        if (!parsed.success) {
          const issues = parsed.error.issues.map((issue) => ({
            path: issue.path.join('.'),
            message: issue.message,
          }));
          invalidByModule[key] = (invalidByModule[key] ?? 0) + 1;
          schemaErrors.push({ moduleId: key, id: String(row.id ?? ''), issues });
        }
      }
    }

    /* 2) 断链检测：数组引用字段 + refType/refId 单引用 */
    const idSets: Record<string, Set<string>> = {};
    for (const key of MODULE_KEYS) idSets[key] = new Set(rowsByModule[key].map((r) => String(r.id ?? '')));
    const brokenRefs: { moduleId: string; id: string; field: string; target: string; targetId: string }[] = [];
    for (const key of MODULE_KEYS) {
      const rules = RULES[key];
      for (const row of rowsByModule[key]) {
        for (const [field, target] of Object.entries(rules?.refs ?? {})) {
          const list = Array.isArray(row[field]) ? (row[field] as unknown[]) : [];
          for (const refId of list.map(String)) {
            if (!idSets[target]?.has(refId)) {
              brokenRefs.push({ moduleId: key, id: String(row.id ?? ''), field, target, targetId: refId });
            }
          }
        }
        const refType = typeof row.refType === 'string' ? row.refType : '';
        const refId = typeof row.refId === 'string' ? row.refId : '';
        if (refType && refId && idSets[refType] && !idSets[refType].has(refId)) {
          brokenRefs.push({ moduleId: key, id: String(row.id ?? ''), field: 'refId', target: refType, targetId: refId });
        }
      }
    }

    /* 3) DAG 断点 + ECS + ACVI（真实数据口径，算法原样调用） */
    const breakpoints = detectBreakpoints(rowsByModule);
    const ecs = scoreEvidences(rowsByModule.evidences ?? []);
    const acvi = computeAcvi(rowsByModule.citations ?? [], rowsByModule.contents ?? []);

    /* 4) 模块状态：未配置 / 字段不合规 / 关联错误 / 存在断点 / 正常 */
    const modules: ModuleStat[] = MODULE_KEYS.map((key) => {
      const count = rowsByModule[key].length;
      const invalid = invalidByModule[key] ?? 0;
      const broken = brokenRefs.filter((item) => item.moduleId === key).length;
      const bp = breakpoints.filter((item) => item.module === key).length;
      const status: ModuleStatus =
        count === 0 ? 'unconfigured' : invalid > 0 ? 'invalid' : broken > 0 ? 'broken-ref' : bp > 0 ? 'gap' : 'ok';
      return { key, count, status, invalid, brokenRefs: broken, breakpoints: bp };
    });

    /* 5) 健康判定：空数据不得判健康；任一错误 / 断链 / 断点存在即不健康 */
    const healthy = totalRecords > 0 && schemaErrors.length === 0 && brokenRefs.length === 0 && breakpoints.length === 0;

    return json({
      ok: true,
      projectId,
      generatedAt: new Date().toISOString(),
      totals: { records: totalRecords, modules: MODULE_KEYS.length, configured: modules.filter((m) => m.count > 0).length },
      empty: totalRecords === 0,
      healthy,
      modules,
      schemaErrors,
      brokenRefs,
      breakpoints,
      ecs: {
        avg: ecs.avg,
        n: ecs.items.length,
        stale: ecs.staleList.length,
        expired: ecs.expiredCount,
        sufficient: ecs.items.length > 0,
      },
      acvi: {
        index: acvi.index,
        mentionRate: acvi.mentionRate,
        citationRate: acvi.citationRate,
        avgPosition: acvi.avgPosition,
        n: acvi.n,
        sufficient: acvi.n > 0,
      },
    });
  });
}
