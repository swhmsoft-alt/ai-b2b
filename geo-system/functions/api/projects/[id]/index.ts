/**
 * /api/projects/:id
 * GET    → 项目详情 + 各模块记录数（读接口公开）
 * PUT    → 编辑项目（写接口）
 * DELETE → 删除项目并清除其全部 module_records（写接口，先子表后主表，原子 batch）
 */
import {
  dbOf,
  fail,
  handle,
  json,
  parseProject,
  projectPatchSchema,
  readJson,
  requireProject,
  requireWrite,
  serializeProject,
  type ApiContext,
} from '../../_lib.ts';

export async function onRequestGet(context: ApiContext): Promise<Response> {
  return handle(async () => {
    const db = dbOf(context.env);
    const id = String(context.params?.id ?? '');
    const project = await requireProject(db, id);
    const { results } = await db
      .prepare('SELECT module_id, COUNT(*) AS count FROM module_records WHERE project_id = ?1 GROUP BY module_id')
      .bind(id)
      .all<{ module_id: string; count: number }>();
    const counts: Record<string, number> = {};
    for (const row of results ?? []) counts[row.module_id] = Number(row.count ?? 0);
    return json({ ok: true, project: serializeProject(project), counts });
  });
}

export async function onRequestPut(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const id = String(context.params?.id ?? '');
    const current = await requireProject(db, id);
    const patch = parseProject(projectPatchSchema, await readJson(context.request), 'project');

    if (Object.keys(patch).length === 0) return fail(400, '请求体没有可更新字段');

    await db
      .prepare(
        `UPDATE projects SET
           name = ?2, website_url = ?3, brand_name = ?4, business_description = ?5,
           target_markets = ?6, target_customers = ?7, status = ?8,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?1`,
      )
      .bind(
        id,
        patch.name ?? current.name,
        patch.websiteUrl ?? current.website_url,
        patch.brandName ?? current.brand_name,
        patch.businessDescription ?? current.business_description,
        patch.targetMarkets ?? current.target_markets,
        patch.targetCustomers ?? current.target_customers,
        patch.status ?? current.status,
      )
      .run();

    const row = await requireProject(db, id);
    return json({ ok: true, project: serializeProject(row) });
  });
}

export async function onRequestDelete(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const id = String(context.params?.id ?? '');
    await requireProject(db, id);

    const counted = await db
      .prepare('SELECT COUNT(*) AS count FROM module_records WHERE project_id = ?1')
      .bind(id)
      .first<{ count: number }>();

    // D1 默认 PRAGMA foreign_keys = OFF，ON DELETE CASCADE 不生效；
    // 显式两条语句（先子表后主表）在 batch 内原子执行，不依赖 CASCADE、不赌 PRAGMA 默认值。
    await db.batch([
      db.prepare('DELETE FROM module_records WHERE project_id = ?1').bind(id),
      db.prepare('DELETE FROM projects WHERE id = ?1').bind(id),
    ]);

    return json({ ok: true, deleted: { projectId: id, records: Number(counted?.count ?? 0) } });
  });
}
