import { useEffect, useState } from 'preact/hooks';
import { readProjectId, readWriteToken, setProjectId, setWriteToken } from '../lib/project-context';
import IngestPanel from './IngestPanel.tsx';

/** 顶部项目条：切换 / 新建 / 编辑 / 删除（二次确认）。批次 2 金丝雀范围，仅对接 /api/projects。 */

interface Project {
  id: string;
  name: string;
  websiteUrl: string;
  brandName: string;
  businessDescription: string;
  targetMarkets: string;
  targetCustomers: string;
  status: string;
}

interface Draft {
  name: string;
  websiteUrl: string;
  brandName: string;
  businessDescription: string;
  targetMarkets: string;
  targetCustomers: string;
  status: string;
}

const EMPTY: Draft = {
  name: '',
  websiteUrl: '',
  brandName: '',
  businessDescription: '',
  targetMarkets: '',
  targetCustomers: '',
  status: 'active',
};

const BTN =
  'padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:inherit;font:inherit;font-size:13px;cursor:pointer';
const BTN_PRIMARY =
  'padding:6px 10px;border:1px solid var(--accent);border-radius:8px;background:var(--accent-strong,#0f766e);color:#fff;font:inherit;font-size:13px;cursor:pointer';
const FIELD =
  'padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:inherit;font:inherit;font-size:13px;min-width:150px';
const LABEL_STYLE = 'display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted)';
const HINT = 'font-size:12px;color:var(--muted)';
const ERR = 'font-size:12px;color:#991b1b';

export default function ProjectBar() {
  const [projects, setProjects] = useState<Project[]>([]);
  const [current, setCurrent] = useState('');
  const [apiState, setApiState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [apiError, setApiError] = useState('');
  const [mode, setMode] = useState<'none' | 'create' | 'edit'>('none');
  const [draft, setDraft] = useState<Draft>({ ...EMPTY });
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);

  const applyProject = (id: string): void => {
    setCurrent(id);
    setProjectId(id);
  };

  const load = async (prefer?: string): Promise<void> => {
    setApiState('loading');
    setApiError('');
    try {
      const res = await fetch('/api/projects', { headers: { accept: 'application/json' } });
      const data = (await res.json()) as { ok?: boolean; projects?: Project[]; error?: string };
      if (!res.ok || data.ok !== true) throw new Error(data.error ?? `HTTP ${res.status}`);
      const list = data.projects ?? [];
      setProjects(list);
      setApiState('ready');
      const want = (prefer ?? readProjectId()).trim();
      const found = list.find((p) => p.id === want);
      if (found) {
        if (want !== readProjectId()) applyProject(found.id);
        else setCurrent(found.id);
      } else if (list.length > 0) {
        applyProject(list[0].id);
      } else {
        setCurrent('');
        setProjectId('');
      }
    } catch (err) {
      setApiState('error');
      setApiError(err instanceof Error ? err.message : String(err));
      setProjects([]);
      setCurrent('');
    }
  };

  useEffect(() => {
    setToken(readWriteToken());
    void load();
  }, []);

  const write = async (method: string, url: string, body?: unknown): Promise<Record<string, unknown>> => {
    const res = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json', 'x-geo-token': readWriteToken() || token },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    if (!res.ok || data.ok !== true) {
      const details = Array.isArray(data.details)
        ? (data.details as { path?: string; message?: string }[])
            .map((i) => `${i.path ?? ''}${i.message ?? ''}`)
            .join('；')
        : '';
      throw new Error(`${String(data.error ?? `HTTP ${res.status}`)}${details ? `（${details}）` : ''}`);
    }
    return data;
  };

  const openCreate = (): void => {
    setMode('create');
    setDraft({ ...EMPTY });
    setError('');
    setNotice('');
    setConfirmDelete(false);
  };

  const openEdit = (): void => {
    const found = projects.find((p) => p.id === current);
    if (!found) return;
    setMode('edit');
    setDraft({
      name: found.name,
      websiteUrl: found.websiteUrl,
      brandName: found.brandName,
      businessDescription: found.businessDescription,
      targetMarkets: found.targetMarkets,
      targetCustomers: found.targetCustomers,
      status: found.status,
    });
    setError('');
    setNotice('');
    setConfirmDelete(false);
  };

  const save = async (): Promise<void> => {
    setBusy(true);
    setError('');
    try {
      if (mode === 'create') {
        const data = await write('POST', '/api/projects', draft);
        const created = data.project as Project | undefined;
        if (created) {
          setProjects((prev) => [created, ...prev.filter((p) => p.id !== created.id)]);
          applyProject(created.id);
          setNotice(`已创建项目：${created.name}`);
        }
      } else if (mode === 'edit' && current) {
        const data = await write('PUT', `/api/projects/${encodeURIComponent(current)}`, draft);
        const updated = data.project as Project | undefined;
        if (updated) {
          setProjects((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
          setNotice(`已保存项目：${updated.name}`);
        }
      }
      setMode('none');
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (): Promise<void> => {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      await write('DELETE', `/api/projects/${encodeURIComponent(current)}`);
      const removed = current;
      const next = projects.find((p) => p.id !== removed);
      setProjects((prev) => prev.filter((p) => p.id !== removed));
      setConfirmDelete(false);
      if (next) applyProject(next.id);
      else {
        setCurrent('');
        setProjectId('');
      }
      setNotice(`已删除项目：${removed}（含其全部记录）`);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const setField = (key: keyof Draft, value: string): void => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div class="panel" style="margin:12px 0;display:flex;flex-direction:column;gap:10px">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
        <span class="mono" style="font-size:12px;color:var(--muted)">
          当前项目
        </span>
        <select
          style={FIELD}
          value={current}
          onChange={(e) => applyProject((e.currentTarget as HTMLSelectElement).value)}
          disabled={apiState !== 'ready' || projects.length === 0}
        >
          {projects.length === 0 && <option value="">（暂无项目）</option>}
          {projects.map((p) => (
            <option value={p.id}>
              {p.name}
              {p.status !== 'active' ? ` · ${p.status}` : ''}
            </option>
          ))}
        </select>
        <button style={BTN} onClick={() => setIngestOpen((open) => !open)} disabled={apiState === 'loading'}>
          {ingestOpen ? '收起自动导入' : '域名自动导入'}
        </button>
        <button style={BTN} onClick={openCreate} disabled={apiState !== 'ready'}>
          新建项目
        </button>
        <button style={BTN} onClick={openEdit} disabled={apiState !== 'ready' || !current}>
          编辑
        </button>
        <button style={BTN} onClick={() => setConfirmDelete(true)} disabled={apiState !== 'ready' || !current}>
          删除
        </button>
        <input
          type="password"
          style={FIELD}
          placeholder="写入令牌 x-geo-token"
          value={token}
          onInput={(e) => {
            const value = (e.currentTarget as HTMLInputElement).value;
            setToken(value);
            setWriteToken(value);
          }}
          title="写操作需 Pages secret GEO_WRITE_TOKEN 的取值；仅存本地浏览器，不随页面下发"
        />
        <span style={HINT}>
          {apiState === 'loading' && '读取项目…'}
          {apiState === 'ready' && `${projects.length} 个项目`}
          {apiState === 'error' && `API 不可用：${apiError}`}
        </span>
        {notice && <span style={HINT}>{notice}</span>}
        {error && <span style={ERR}>{error}</span>}
      </div>

      {ingestOpen && (
        <IngestPanel
          currentProjectId={current}
          onProjectActivated={(id) => void load(id)}
          onClose={() => setIngestOpen(false)}
        />
      )}

      {confirmDelete && current && (
        <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;border:1px solid #fecaca;background:#fef2f2;color:#991b1b;border-radius:8px;padding:8px 12px;font-size:13px">
          <span>
            确认删除项目 <b class="mono">{current}</b> 及其全部模块记录？该操作不可撤销。
          </span>
          <button style={BTN} onClick={() => void remove()} disabled={busy}>
            确认删除
          </button>
          <button style={BTN} onClick={() => setConfirmDelete(false)} disabled={busy}>
            取消
          </button>
        </div>
      )}

      {mode !== 'none' && (
        <div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(210px,1fr))">
          <label style={LABEL_STYLE}>
            项目名称 *
            <input
              style={FIELD}
              value={draft.name}
              onInput={(e) => setField('name', (e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label style={LABEL_STYLE}>
            官网 URL
            <input
              style={FIELD}
              value={draft.websiteUrl}
              onInput={(e) => setField('websiteUrl', (e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label style={LABEL_STYLE}>
            品牌名
            <input
              style={FIELD}
              value={draft.brandName}
              onInput={(e) => setField('brandName', (e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label style={LABEL_STYLE}>
            目标市场
            <input
              style={FIELD}
              value={draft.targetMarkets}
              onInput={(e) => setField('targetMarkets', (e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label style={LABEL_STYLE}>
            目标客户
            <input
              style={FIELD}
              value={draft.targetCustomers}
              onInput={(e) => setField('targetCustomers', (e.currentTarget as HTMLInputElement).value)}
            />
          </label>
          <label style={LABEL_STYLE}>
            状态
            <select
              style={FIELD}
              value={draft.status}
              onChange={(e) => setField('status', (e.currentTarget as HTMLSelectElement).value)}
            >
              <option value="active">active</option>
              <option value="paused">paused</option>
              <option value="archived">archived</option>
            </select>
          </label>
          <label style={`${LABEL_STYLE};grid-column:1 / -1`}>
            业务说明
            <textarea
              style={`${FIELD};min-height:64px`}
              value={draft.businessDescription}
              onInput={(e) => setField('businessDescription', (e.currentTarget as HTMLTextAreaElement).value)}
            />
          </label>
          <div style="display:flex;gap:10px;align-items:center;grid-column:1 / -1">
            <button style={BTN_PRIMARY} onClick={() => void save()} disabled={busy}>
              {mode === 'create' ? '创建项目' : '保存修改'}
            </button>
            <button style={BTN} onClick={() => setMode('none')} disabled={busy}>
              取消
            </button>
            {mode === 'edit' && <span style={HINT}>id 不可修改：{current}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
