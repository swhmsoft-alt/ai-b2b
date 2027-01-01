import { useCallback, useEffect, useMemo, useState } from 'preact/hooks';
import RecordForm from './RecordForm.tsx';
import { onProjectChange, onRecordsChange, readProjectId, readWriteToken } from '../lib/project-context';

export interface ColumnDef {
  key: string;
  label: string;
}

export interface TableRow {
  id: string;
  fixture: boolean;
  [key: string]: unknown;
}

interface Props {
  moduleKey: string;
  rows: TableRow[];
  columns: ColumnDef[];
}

/** 批次 3：全部 12 模块接入 D1 API；白名单与 src/lib/schemas.ts 的 MODULE_KEYS 保持一致 */
const API_MODULES = [
  'scenarios',
  'demands',
  'intents',
  'competitors',
  'entities',
  'evidences',
  'contents',
  'indexations',
  'citations',
  'actions',
  'measurements',
  'compliance',
];

const BTN =
  'padding:4px 8px;border:1px solid var(--line);border-radius:6px;background:var(--surface);color:inherit;font:inherit;font-size:12px;cursor:pointer';
const BTN_PRIMARY =
  'padding:6px 10px;border:1px solid var(--accent);border-radius:8px;background:var(--accent-strong,#0f766e);color:#fff;font:inherit;font-size:13px;cursor:pointer';
const BTN_DANGER =
  'padding:4px 8px;border:1px solid #fecaca;border-radius:6px;background:#fef2f2;color:#991b1b;font:inherit;font-size:12px;cursor:pointer';
const HINT = 'font-size:12px;color:var(--muted)';
const ERR = 'font-size:12px;color:#991b1b';

const text = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

export default function ModuleTable({ moduleKey, rows, columns }: Props) {
  const apiEnabled = API_MODULES.includes(moduleKey);

  const [q, setQ] = useState('');
  const [realOnly, setRealOnly] = useState(false);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);

  const [projectId, setProjectId] = useState('');
  const [apiRows, setApiRows] = useState<TableRow[]>([]);
  const [apiState, setApiState] = useState<'off' | 'idle' | 'loading' | 'ready' | 'error'>('off');
  const [apiError, setApiError] = useState('');
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Record<string, unknown> | null>(null);
  const [pendingDelete, setPendingDelete] = useState('');
  const [opMsg, setOpMsg] = useState('');
  const [opError, setOpError] = useState('');

  /** 项目上下文：URL ?p= 优先，localStorage 兜底；切换项目即重新拉取，防止串数据 */
  useEffect(() => {
    if (!apiEnabled) return;
    setProjectId(readProjectId());
    return onProjectChange((id) => {
      setProjectId(id);
      setFormOpen(false);
      setEditing(null);
      setPendingDelete('');
      setOpMsg('');
      setOpError('');
    });
  }, [apiEnabled]);

  const load = useCallback(
    async (pid: string): Promise<void> => {
      if (!apiEnabled) return;
      if (!pid) {
        setApiRows([]);
        setApiState('idle');
        return;
      }
      setApiState('loading');
      setApiError('');
      try {
        const res = await fetch(
          `/api/projects/${encodeURIComponent(pid)}/modules/${encodeURIComponent(moduleKey)}`,
          { headers: { accept: 'application/json' } },
        );
        const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
        if (!res.ok || data.ok !== true) throw new Error(String(data.error ?? `HTTP ${res.status}`));
        const records = Array.isArray(data.records) ? (data.records as Record<string, unknown>[]) : [];
        setApiRows(
          records.map((r) => ({ ...r, id: String(r.id ?? ''), fixture: false })) as unknown as TableRow[],
        );
        setApiState('ready');
      } catch (err) {
        setApiRows([]);
        setApiError(err instanceof Error ? err.message : String(err));
        setApiState('error');
      }
    },
    [apiEnabled, moduleKey],
  );

  useEffect(() => {
    void load(projectId);
  }, [load, projectId]);

  /** 自动导入等批量写入完成后重新拉取本模块列表 */
  useEffect(() => {
    if (!apiEnabled) return;
    return onRecordsChange(() => {
      void load(readProjectId());
    });
  }, [apiEnabled, load]);

  const removeRecord = async (id: string): Promise<void> => {
    setOpError('');
    setOpMsg('');
    try {
      const res = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/modules/${encodeURIComponent(
          moduleKey,
        )}/${encodeURIComponent(id)}`,
        { method: 'DELETE', headers: { 'x-geo-token': readWriteToken() } },
      );
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok !== true) throw new Error(String(data.error ?? `HTTP ${res.status}`));
      setPendingDelete('');
      setOpMsg(`已删除记录：${id}`);
      await load(projectId);
    } catch (err) {
      setOpError(err instanceof Error ? err.message : String(err));
    }
  };

  /** 有项目上下文时：真实记录 + 演示数据并存（演示数据只读，供链路演示） */
  const allRows = useMemo(
    () => (apiEnabled && projectId ? [...apiRows, ...rows] : rows),
    [apiEnabled, projectId, apiRows, rows],
  );

  const fixtureCount = useMemo(() => allRows.filter((r) => r.fixture).length, [allRows]);

  const view = useMemo(() => {
    const kw = q.trim().toLowerCase();
    let list = allRows.filter((row) => {
      if (realOnly && row.fixture) return false;
      if (!kw) return true;
      const haystack = [row.id, ...columns.map((c) => text(row[c.key]))].join(' ').toLowerCase();
      return haystack.includes(kw);
    });
    if (sortKey) {
      list = [...list].sort((a, b) => {
        const av = text(a[sortKey]);
        const bv = text(b[sortKey]);
        const cmp = av.localeCompare(bv, 'zh-CN', { numeric: true });
        return sortAsc ? cmp : -cmp;
      });
    }
    return list;
  }, [allRows, q, realOnly, sortKey, sortAsc, columns]);

  const toggleSort = (key: string) => {
    if (sortKey === key) {
      setSortAsc((v) => !v);
    } else {
      setSortKey(key);
      setSortAsc(true);
    }
  };

  const mark = (key: string) => (sortKey === key ? (sortAsc ? ' ↑' : ' ↓') : '');

  return (
    <div>
      <div class="toolbar">
        <input
          type="search"
          placeholder="搜索关键词 / 文本 / id …"
          value={q}
          onInput={(e) => setQ((e.currentTarget as HTMLInputElement).value)}
        />
        <label>
          <input
            type="checkbox"
            checked={realOnly}
            onChange={(e) => setRealOnly((e.currentTarget as HTMLInputElement).checked)}
          />
          仅看真实数据
        </label>
        <span class="count">
          {view.length} / {allRows.length} 条{fixtureCount > 0 ? `（演示 ${fixtureCount}）` : ''}
        </span>
        {apiEnabled && (
          <button
            style={BTN_PRIMARY}
            disabled={!projectId || apiState !== 'ready'}
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
              setOpMsg('');
              setOpError('');
            }}
          >
            新增记录
          </button>
        )}
        {apiEnabled && <span style={HINT}>数据源：D1（项目 {projectId || '未选择'}）+ 演示 JSON</span>}
        {opMsg && <span style={HINT}>{opMsg}</span>}
        {opError && <span style={ERR}>{opError}</span>}
      </div>

      {apiEnabled && !projectId && (
        <div class="notice">
          未选择项目：当前仅显示演示数据。请在上方项目条选择或新建项目后再进行新增 / 编辑 / 删除。
        </div>
      )}

      {apiEnabled && projectId && apiState === 'loading' && (
        <div class="notice">
          正在读取项目 <code class="mono">{projectId}</code> 的 {moduleKey} 记录…
        </div>
      )}

      {apiEnabled && projectId && apiState === 'error' && (
        <div class="notice" style="border-color:#fecaca;background:#fef2f2;color:#991b1b">
          读取失败：{apiError}
        </div>
      )}

      {apiEnabled && projectId && apiState === 'ready' && apiRows.length === 0 && (
        <div class="notice">
          该项目暂无 {moduleKey} 真实记录（空状态）
          {fixtureCount > 0 ? '；下方表格同时展示演示数据。' : ''}
        </div>
      )}

      {apiEnabled && projectId && formOpen && (
        <RecordForm
          key={`${moduleKey}:${editing && typeof editing.id === 'string' ? editing.id : 'new'}`}
          moduleKey={moduleKey}
          projectId={projectId}
          record={editing}
          onSaved={() => {
            setFormOpen(false);
            setEditing(null);
            setOpMsg('已保存记录');
            void load(projectId);
          }}
          onCancel={() => {
            setFormOpen(false);
            setEditing(null);
          }}
        />
      )}

      <div class="panel" style="padding:0;overflow-x:auto">
        <table>
          <thead>
            <tr>
              <th class="mono">
                <button class="th-btn" onClick={() => toggleSort('id')}>
                  ID{mark('id')}
                </button>
              </th>
              {columns.map((c) => (
                <th>
                  <button class="th-btn" onClick={() => toggleSort(c.key)}>
                    {c.label}
                    {mark(c.key)}
                  </button>
                </th>
              ))}
              <th class="mono">数据</th>
              <th class="mono">操作</th>
            </tr>
          </thead>
          <tbody>
            {view.map((row) => {
              const detailHref =
                apiEnabled && !row.fixture && projectId
                  ? `/m/${moduleKey}/detail/?id=${encodeURIComponent(row.id)}&p=${encodeURIComponent(projectId)}`
                  : `/m/${moduleKey}/${row.id}/`;
              return (
                <tr>
                  <td class="mono">
                    <a href={detailHref} style="color:var(--accent-strong)">
                      {row.id}
                    </a>
                  </td>
                  {columns.map((c) => (
                    <td class={text(row[c.key]) === '—' ? 'dim' : undefined}>{text(row[c.key])}</td>
                  ))}
                  <td class="mono">
                    {row.fixture ? <span class="tag warn">演示</span> : <span class="tag">真实</span>}
                  </td>
                  <td>
                    {apiEnabled && !row.fixture && projectId ? (
                      pendingDelete === row.id ? (
                        <>
                          <button style={BTN_DANGER} onClick={() => void removeRecord(row.id)}>
                            确认删除
                          </button>{' '}
                          <button style={BTN} onClick={() => setPendingDelete('')}>
                            取消
                          </button>
                        </>
                      ) : (
                        <>
                          <button
                            style={BTN}
                            onClick={() => {
                              setEditing(row);
                              setFormOpen(true);
                              setOpMsg('');
                              setOpError('');
                            }}
                          >
                            编辑
                          </button>{' '}
                          <button style={BTN} onClick={() => setPendingDelete(row.id)}>
                            删除
                          </button>
                        </>
                      )
                    ) : (
                      <span class="dim">只读</span>
                    )}
                  </td>
                </tr>
              );
            })}
            {view.length === 0 && (
              <tr>
                <td colSpan={columns.length + 3} class="dim" style="padding:18px">
                  没有符合条件的记录。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
