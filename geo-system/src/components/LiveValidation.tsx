import { useEffect, useState } from 'preact/hooks';
import { onProjectChange, onRecordsChange, readProjectId } from '../lib/project-context';
import { BREAKPOINT_LABELS } from '../lib/geo-algorithms';

/**
 * 实时校验看板（批次 3）：真实项目口径来自 GET /api/projects/:id/validate。
 * 空数据红线：empty / count === 0 的模块一律显示「未配置」，健康节点只统计 status === 'ok' 的模块，
 * 严禁出现 0 数据却 12/12 健康。无当前项目时本组件不渲染任何校验数据，
 * 页面保留 gaps.json 演示沙盘口径。
 */

export interface LiveValidationProps {
  /** kpi = 首页 KPI 摘要 + 模块状态表；gaps = 完整明细表 */
  variant?: 'kpi' | 'gaps';
}

interface ModuleStat {
  key: string;
  count: number;
  status: string;
  invalid: number;
  brokenRefs: number;
  breakpoints: number;
}

interface ValidateData {
  ok: boolean;
  projectId: string;
  generatedAt: string;
  totals: { records: number; modules: number; configured: number };
  empty: boolean;
  healthy: boolean;
  modules: ModuleStat[];
  schemaErrors: { moduleId: string; id: string; issues: { path: string; message: string }[] }[];
  brokenRefs: { moduleId: string; id: string; field: string; target: string; targetId: string }[];
  breakpoints: { kind: string; severity: string; module: string; where: string; message: string; fix: string }[];
  ecs: { avg: number; n: number; stale: number; expired: number; sufficient: boolean };
  acvi: { index: number; mentionRate: number; citationRate: number; avgPosition: number; n: number; sufficient: boolean };
  error?: string;
}

const STATUS: Record<string, { text: string; cls: string }> = {
  ok: { text: '正常', cls: 'ok' },
  unconfigured: { text: '未配置', cls: 'na' },
  invalid: { text: '字段不合规', cls: 'bad' },
  'broken-ref': { text: '关联错误', cls: 'bad' },
  gap: { text: '存在断点', cls: 'warn' },
};

const MODULE_LABEL: Record<string, string> = {
  scenarios: '场景',
  demands: '需求',
  intents: '意图',
  competitors: '竞争',
  entities: '实体',
  evidences: '事实',
  contents: '内容',
  indexations: '收录',
  citations: '引用',
  actions: '转化',
  measurements: '测量',
  compliance: '合规',
};

const SEVERITY: Record<string, { text: string; cls: string }> = {
  high: { text: '高', cls: 'warn' },
  medium: { text: '中', cls: '' },
  low: { text: '低', cls: '' },
};

const BTN =
  'padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:inherit;font:inherit;font-size:13px;cursor:pointer';

export default function LiveValidation({ variant = 'kpi' }: LiveValidationProps) {
  const [projectId, setProjectId] = useState('');
  const [data, setData] = useState<ValidateData | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    setProjectId(readProjectId());
    const offProject = onProjectChange((id) => setProjectId(id));
    const offRecords = onRecordsChange(() => setTick((t) => t + 1));
    return () => {
      offProject();
      offRecords();
    };
  }, []);

  useEffect(() => {
    if (!projectId) {
      setData(null);
      setState('idle');
      return;
    }
    let cancelled = false;
    setState('loading');
    setError('');
    fetch(`/api/projects/${encodeURIComponent(projectId)}/validate`, {
      headers: { accept: 'application/json' },
    })
      .then(async (res) => {
        const payload = (await res.json().catch(() => ({}))) as ValidateData;
        if (!res.ok || payload.ok !== true) throw new Error(String(payload.error ?? `HTTP ${res.status}`));
        return payload;
      })
      .then((payload) => {
        if (cancelled) return;
        setData(payload);
        setState('ready');
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : String(err));
        setState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, tick]);

  if (!projectId) {
    return (
      <p class="meta" style="margin-top:10px">
        未选择真实项目：当前为演示沙盘口径（<code>gaps.json</code>）。在上方「当前项目」选择或新建项目后，本区切换为
        <b> 实时校验口径</b>（D1）。
      </p>
    );
  }

  if (state === 'loading' || state === 'idle') {
    return <div class="notice">正在执行实时校验（项目 {projectId}）…</div>;
  }

  if (state === 'error' || !data) {
    return (
      <div class="notice" style="border-color:#fecaca;background:#fef2f2;color:#991b1b">
        实时校验读取失败：{error}
      </div>
    );
  }

  const empty = data.empty || data.totals.records === 0;
  const totalModules = data.modules.length;
  const okModules = empty ? 0 : data.modules.filter((m) => m.status === 'ok').length;
  const compliance = data.modules.find((m) => m.key === 'compliance');
  const complianceStat = compliance
    ? (STATUS[compliance.status] ?? { text: compliance.status, cls: '' })
    : { text: '未配置', cls: 'na' };
  const healthTag = empty
    ? { text: '空项目 · 未配置任何模块', cls: 'na' }
    : data.healthy
      ? { text: '健康', cls: 'ok' }
      : { text: '不健康', cls: 'bad' };

  return (
    <section style="margin:16px 0">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
        <h2 style="margin:0">实时口径（D1 项目）</h2>
        <span class={`tag ${healthTag.cls}`}>{healthTag.text}</span>
        <span class="mono" style="font-size:12px;color:var(--muted)">
          项目 {data.projectId} · 记录 {data.totals.records} 条 · 已配置模块 {data.totals.configured}/
          {data.totals.modules} · 生成于 {data.generatedAt}
        </span>
        <button style={BTN} onClick={() => window.location.reload()}>
          重新校验
        </button>
      </div>

      {variant === 'kpi' && (
        <div class="kpi-grid" style="margin-top:12px">
          <div class="kpi">
            <div class="kpi-label">实时 ECS（证据置信度）</div>
            <div class={`kpi-value ${data.ecs.sufficient ? (data.ecs.avg >= 60 ? 'accent' : 'warn') : 'warn'}`}>
              {data.ecs.sufficient ? data.ecs.avg : '未配置'}
              {data.ecs.sufficient && <span class="unit">/ 100</span>}
            </div>
            <div class="kpi-note">
              {data.ecs.sufficient
                ? `证据 ${data.ecs.n} 条 · 过期预警 ${data.ecs.stale} · 已过期 ${data.ecs.expired}`
                : '该模块 0 条记录，不足以下结论'}
            </div>
          </div>

          <div class="kpi">
            <div class="kpi-label">实时健康节点</div>
            <div class={`kpi-value ${okModules === totalModules && !empty ? 'ok' : 'warn'}`}>
              {okModules}
              <span class="unit">/ {totalModules}</span>
            </div>
            <div class="kpi-note">
              {empty ? '空项目：0 条记录，未配置任何模块（不判健康）' : '仅统计状态为「正常」的模块'}
            </div>
          </div>

          <div class="kpi">
            <div class="kpi-label">断链引用 / 字段不合规</div>
            <div
              class={`kpi-value ${
                data.brokenRefs.length === 0 && data.schemaErrors.length === 0
                  ? empty
                    ? 'warn'
                    : 'ok'
                  : 'danger'
              }`}
            >
              {empty ? '未配置' : data.brokenRefs.length + data.schemaErrors.length}
            </div>
            <div class="kpi-note">
              关联错误（断链）{data.brokenRefs.length} 条 · 字段不合规 {data.schemaErrors.length} 条
            </div>
          </div>

          <div class="kpi">
            <div class="kpi-label">DAG 断点 / ACVI</div>
            <div class={`kpi-value ${data.breakpoints.length === 0 ? (empty ? 'warn' : 'ok') : 'danger'}`}>
              {empty ? '未配置' : data.breakpoints.length}
            </div>
            <div class="kpi-note">
              ACVI {data.acvi.sufficient ? `${data.acvi.index}（引用 ${data.acvi.n} 条）` : '未配置'} · 合规状态{' '}
              {complianceStat.text}
            </div>
          </div>
        </div>
      )}

      <h2 style="margin-top:18px">模块状态（真实项目口径）</h2>
      <div class="panel" style="padding:0;overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th class="mono">模块</th>
              <th class="mono">记录数</th>
              <th>状态</th>
              <th class="mono">字段不合规</th>
              <th class="mono">关联错误</th>
              <th class="mono">断点</th>
            </tr>
          </thead>
          <tbody>
            {data.modules.map((m) => {
              const st = STATUS[m.status] ?? { text: m.status, cls: '' };
              return (
                <tr>
                  <td class="mono">
                    <a
                      href={`/m/${m.key}/?p=${encodeURIComponent(data.projectId)}`}
                      style="color:var(--accent-strong)"
                    >
                      {m.key}
                    </a>{' '}
                    <span class="dim">{MODULE_LABEL[m.key] ?? ''}</span>
                  </td>
                  <td class="mono">{m.count}</td>
                  <td>
                    <span class={`tag ${st.cls}`}>{st.text}</span>
                  </td>
                  <td class="mono">{m.invalid}</td>
                  <td class="mono">{m.brokenRefs}</td>
                  <td class="mono">{m.breakpoints}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {variant === 'gaps' && (
        <>
          <h2>实时断链引用（{data.brokenRefs.length}）</h2>
          {data.brokenRefs.length === 0 ? (
            <div class="panel">
              {empty
                ? '空项目：0 条记录、无已配置模块，链路完整性尚未建立（不代表健康）。'
                : '当前没有断链引用。'}
            </div>
          ) : (
            <div class="panel" style="padding:0;overflow-x:auto">
              <table>
                <thead>
                  <tr>
                    <th class="mono">来源</th>
                    <th class="mono">字段</th>
                    <th class="mono">引用目标</th>
                    <th class="mono">缺失 id</th>
                  </tr>
                </thead>
                <tbody>
                  {data.brokenRefs.map((ref) => (
                    <tr>
                      <td class="mono">
                        {ref.moduleId}/{ref.id}
                      </td>
                      <td class="mono">{ref.field}</td>
                      <td class="mono">{ref.target}</td>
                      <td class="mono">{ref.targetId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <h2>实时 DAG 断点（{data.breakpoints.length}）</h2>
          {data.breakpoints.length === 0 ? (
            <div class="panel">
              {empty
                ? '空项目：无记录，无法评估链路断点（不代表健康）。'
                : '当前没有需求悬空 / 无据断言 / 抓取黑洞 / 转化漏水断点。'}
            </div>
          ) : (
            <div class="panel" style="padding:0;overflow-x:auto">
              <table>
                <thead>
                  <tr>
                    <th class="mono">类型</th>
                    <th class="mono">位置</th>
                    <th>说明</th>
                    <th>修复建议</th>
                  </tr>
                </thead>
                <tbody>
                  {data.breakpoints.map((bp) => {
                    const sev = SEVERITY[bp.severity] ?? { text: bp.severity, cls: '' };
                    return (
                      <tr>
                        <td class="mono">
                          <span class={`tag ${sev.cls}`}>{sev.text}</span>{' '}
                          {BREAKPOINT_LABELS[bp.kind] ?? bp.kind}
                        </td>
                        <td class="mono">{bp.where}</td>
                        <td>{bp.message}</td>
                        <td>{bp.fix}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          <h2>实时字段不合规（{data.schemaErrors.length}）</h2>
          {data.schemaErrors.length === 0 ? (
            <div class="panel">{empty ? '空项目：无记录可校验。' : '当前没有字段不合规记录。'}</div>
          ) : (
            <div class="panel" style="padding:0;overflow-x:auto">
              <table>
                <thead>
                  <tr>
                    <th class="mono">模块</th>
                    <th class="mono">记录 id</th>
                    <th>问题</th>
                  </tr>
                </thead>
                <tbody>
                  {data.schemaErrors.map((item) => (
                    <tr>
                      <td class="mono">{item.moduleId}</td>
                      <td class="mono">{item.id}</td>
                      <td>{item.issues.map((i) => `${i.path || '(根)'}: ${i.message}`).join('；')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
