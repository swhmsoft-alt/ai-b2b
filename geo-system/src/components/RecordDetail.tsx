import { useEffect, useMemo, useState } from 'preact/hooks';
import { onProjectChange, readProjectId } from '../lib/project-context';
import {
  PRIMARY_FIELDS,
  SIDEBAR_FIELDS,
  isPillField,
  isRelationField,
  labelEnOf,
  labelOf,
  pillItems,
  valueText,
} from '../lib/fieldLabels';

/**
 * 真实记录详情（客户端按 id 拉取渲染）。批次 2 金丝雀：仅 demands。
 * 路由方案 A（无冲突）：/m/<module>/detail/?id=<recordId>&p=<projectId> 静态壳页；
 * 演示数据的 /m/<module>/<id>/ 静态详情页保持不变。
 */

export interface RecordDetailProps {
  moduleKey: string;
}

/** API 冗余列与 title/fixture/id 不进业务字段分组 */
const HIDDEN = new Set([
  'id',
  'fixture',
  'title',
  'moduleId',
  'projectId',
  'recordType',
  'status',
  'createdAt',
  'updatedAt',
]);

/** L09 / L10 专属区块字段：由下方推荐诊断卡与 RFQ 漏斗卡单独渲染，不进通用分组 */
const SPECIAL = new Set([
  'inShortlist',
  'position',
  'competitors',
  'recommendationReason',
  'evidenceRefs',
  'slaHours',
  'rfqFunnel',
]);

const POSITION_LABELS: Record<string, string> = {
  first: '首位推荐',
  listed: '备选短名单',
  neutral: '中立提及',
  distorted: '存在失真',
};

const RFQ_STATUS_LABELS: Record<string, string> = {
  done: '已完成',
  active: '进行中',
  todo: '待启动',
  blocked: '受阻',
};

const positionLabel = (value: unknown): string =>
  typeof value === 'string' ? (POSITION_LABELS[value] ?? value) : '未采集';

const statusLabel = (value: unknown): string =>
  typeof value === 'string' ? (RFQ_STATUS_LABELS[value] ?? value) : '待启动';

const BTN =
  'padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:inherit;font:inherit;font-size:13px;cursor:pointer;text-decoration:none';

export default function RecordDetail({ moduleKey }: RecordDetailProps) {
  const [projectId, setProjectId] = useState('');
  const [recordId, setRecordId] = useState('');
  const [record, setRecord] = useState<Record<string, unknown> | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    const sync = (): void => {
      try {
        const url = new URL(window.location.href);
        setRecordId((url.searchParams.get('id') ?? '').trim());
      } catch {
        setRecordId('');
      }
      setProjectId(readProjectId());
    };
    sync();
    return onProjectChange(() => sync());
  }, []);

  useEffect(() => {
    if (!projectId || !recordId) {
      setState('idle');
      setRecord(null);
      return;
    }
    let cancelled = false;
    setState('loading');
    setError('');
    const url = `/api/projects/${encodeURIComponent(projectId)}/modules/${encodeURIComponent(
      moduleKey,
    )}/${encodeURIComponent(recordId)}`;
    fetch(url, { headers: { accept: 'application/json' } })
      .then(async (res) => {
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok || data.ok !== true) throw new Error(String(data.error ?? `HTTP ${res.status}`));
        return (data.record ?? null) as Record<string, unknown> | null;
      })
      .then((rec) => {
        if (cancelled) return;
        setRecord(rec);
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
  }, [projectId, recordId, moduleKey]);

  const groups = useMemo(() => {
    const primary: [string, unknown][] = [];
    const sidebar: [string, unknown][] = [];
    const others: [string, unknown][] = [];
    for (const [key, value] of Object.entries(record ?? {})) {
      if (HIDDEN.has(key) || SPECIAL.has(key) || isRelationField(key)) continue;
      if (PRIMARY_FIELDS.includes(key)) primary.push([key, value]);
      else if (SIDEBAR_FIELDS.includes(key)) sidebar.push([key, value]);
      else others.push([key, value]);
    }
    return { primary, sidebar, others };
  }, [record]);

  if (!projectId || !recordId) {
    return (
      <div class="notice">
        缺少参数：请在链接中提供 <code>?id=&lt;recordId&gt;</code> 与 <code>?p=&lt;projectId&gt;</code>，或先在上方项目条选择项目。
      </div>
    );
  }
  if (state === 'loading' || state === 'idle') return <div class="notice">正在读取记录 {recordId} …</div>;
  if (state === 'error') {
    return (
      <div class="notice" style="border-color:#fecaca;background:#fef2f2;color:#991b1b">
        读取失败：{error}
      </div>
    );
  }
  if (!record) return <div class="notice">记录不存在：{moduleKey}/{recordId}</div>;

  const title = typeof record.title === 'string' && record.title ? record.title : recordId;

  return (
    <div>
      <h1 class="detail-title">{title}</h1>

      <div class="detail-dev dev-only">
        <span class="dev-badge">
          {moduleKey}/{recordId}
        </span>
        <span class="dev-badge">项目 {projectId}</span>
        {typeof record.updatedAt === 'string' && <span class="dev-badge">更新于 {record.updatedAt}</span>}
      </div>

      <div style="display:flex;gap:10px;margin:12px 0">
        <a style={BTN} href={`/m/${moduleKey}/?p=${encodeURIComponent(projectId)}`}>
          返回 {moduleKey} 列表
        </a>
      </div>

      <div class="detail-grid">
        <div class="detail-main">
          {moduleKey === 'citations' && (
            <section class="biz-card diag-card">
              <div class="biz-label">
                推荐诊断<span class="label-en">· Recommendation Diagnosis</span>
              </div>
              <div class="diag-step">
                <div class="diag-step-title">① 引用摘录</div>
                <p class="biz-text">
                  {typeof record.snippet === 'string' && record.snippet ? record.snippet : '未采集引用摘录'}
                </p>
              </div>
              <div class="diag-step">
                <div class="diag-step-title">② 短名单与顺位</div>
                <div class="diag-kv">
                  <span>是否进入短名单：{record.inShortlist === true ? '是' : '否'}</span>
                  <span>推荐顺位：{positionLabel(record.position)}</span>
                </div>
                {Array.isArray(record.competitors) && record.competitors.length > 0 && (
                  <div class="pill-group diag-competitors">
                    {(record.competitors as unknown[]).map((item) => (
                      <span class="cond-pill">{String(item)}</span>
                    ))}
                  </div>
                )}
              </div>
              <div class="diag-step">
                <div class="diag-step-title">③ 推荐理由与证据回链</div>
                {typeof record.recommendationReason === 'string' && record.recommendationReason ? (
                  <p class="biz-text">{record.recommendationReason}</p>
                ) : (
                  <p class="biz-text">未采集推荐理由</p>
                )}
                {Array.isArray(record.evidenceRefs) && record.evidenceRefs.length > 0 ? (
                  <div class="pill-group diag-refs">
                    {(record.evidenceRefs as unknown[]).map((id) => (
                      <a
                        class="cond-pill"
                        href={`/m/evidences/detail/?id=${encodeURIComponent(String(id))}&p=${encodeURIComponent(
                          projectId,
                        )}`}
                      >
                        {String(id)}
                      </a>
                    ))}
                  </div>
                ) : (
                  <p class="biz-text">暂无证据回链（会触发「有推荐无证据回链」断点）</p>
                )}
              </div>
            </section>
          )}

          {moduleKey === 'actions' && (
            <section class="biz-card">
              <div class="biz-label">
                询盘转化漏斗<span class="label-en">· RFQ Funnel</span>
                {typeof record.slaHours === 'number' && <span class="rfq-sla">首次响应 SLA {record.slaHours}h</span>}
              </div>
              <div class="rfq-funnel">
                {(Array.isArray(record.rfqFunnel)
                  ? (record.rfqFunnel as {
                      stage?: string;
                      label?: string;
                      status?: string;
                      metric?: string;
                      note?: string;
                    }[])
                  : []
                ).map((step, index) => (
                  <div class={`rfq-step st-${step.status ?? 'todo'}`}>
                    <div class="rfq-index">{index + 1}</div>
                    <div class="rfq-body">
                      <div class="rfq-label">
                        {step.label ?? step.stage ?? '环节'}
                        <span class="rfq-status">{statusLabel(step.status)}</span>
                      </div>
                      {step.metric && <div class="rfq-metric">{step.metric}</div>}
                      {step.note && <div class="rfq-note">{step.note}</div>}
                    </div>
                  </div>
                ))}
                {(!Array.isArray(record.rfqFunnel) || record.rfqFunnel.length === 0) && (
                  <p class="biz-text">未采集询盘漏斗（请在 actions.rfqFunnel 补充 5 步环节）</p>
                )}
              </div>
            </section>
          )}

          {groups.primary.map(([key, value]) => (
            <section class="biz-card">
              <div class="biz-label">
                {labelOf(key)}
                {labelEnOf(key) && <span class="label-en">· {labelEnOf(key)}</span>}
                <span class="dev-only field-raw">{key}</span>
              </div>
              {isPillField(key, value) ? (
                <div class="pill-group">
                  {pillItems(moduleKey, key, value).map((item) => (
                    <span class="cond-pill">{item}</span>
                  ))}
                </div>
              ) : (
                <p class="biz-text">{valueText(moduleKey, key, value)}</p>
              )}
            </section>
          ))}

          {groups.others.length > 0 && (
            <section class="biz-card others-card">
              <div class="biz-label">其他信息</div>
              <div class="kv">
                {groups.others.map(([key, value]) => (
                  <>
                    <div class="k">
                      {labelOf(key)}
                      <span class="dev-only field-raw">{key}</span>
                    </div>
                    <div class="v">
                      {isPillField(key, value) ? (
                        <div class="pill-group">
                          {pillItems(moduleKey, key, value).map((item) => (
                            <span class="cond-pill">{item}</span>
                          ))}
                        </div>
                      ) : (
                        valueText(moduleKey, key, value)
                      )}
                    </div>
                  </>
                ))}
              </div>
            </section>
          )}
        </div>

        <aside class="side-col">
          <section class="profile-card">
            <div class="profile-head">
              业务摘要<span class="label-en">· Record Snapshot</span>
            </div>
            {groups.sidebar.length > 0 ? (
              groups.sidebar.map(([key, value]) => (
                <div class="profile-row">
                  <span class="profile-k">
                    {labelOf(key)}
                    <span class="dev-only field-raw">{key}</span>
                  </span>
                  <span class="profile-v">{valueText(moduleKey, key, value)}</span>
                </div>
              ))
            ) : (
              <p class="biz-text">无摘要字段</p>
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
