import { useEffect, useState } from 'preact/hooks';
import { readWriteToken } from '../lib/project-context';
import { labelOf } from '../lib/fieldLabels';
import {
  FORM_FIELDS,
  draftToPayload,
  recordToDraft,
  type FieldDef,
  type ModuleFormDef,
} from '../lib/formFields';

/**
 * 通用记录表单（批次 3：覆盖全部 12 模块）。
 * 字段由 src/lib/formFields.ts 的 FORM_FIELDS 驱动（来源 src/lib/schemas.ts），
 * 各模块保留自有字段；fixture 固定 false（真实记录），校验由 API 侧 Zod 执行。
 */

export interface RecordFormProps {
  moduleKey: string;
  projectId: string;
  /** 传入已有记录 = 编辑；null = 新建 */
  record?: Record<string, unknown> | null;
  onSaved: () => void;
  onCancel: () => void;
}

const EMPTY_DEF: ModuleFormDef = { labelField: 'title', fields: [] };

const BTN =
  'padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:inherit;font:inherit;font-size:13px;cursor:pointer';
const BTN_PRIMARY =
  'padding:6px 10px;border:1px solid var(--accent);border-radius:8px;background:var(--accent-strong,#0f766e);color:#fff;font:inherit;font-size:13px;cursor:pointer';
const FIELD =
  'padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:inherit;font:inherit;font-size:13px;width:100%';
const LABEL_STYLE = 'display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted)';
const HINT = 'font-size:12px;color:var(--muted)';
const ERR = 'font-size:12px;color:#991b1b';

/** 字段元数据由 formFields.ts 提供，本文件不再维护模块专属默认值。 */

export default function RecordForm({ moduleKey, projectId, record, onSaved, onCancel }: RecordFormProps) {
  const def = FORM_FIELDS[moduleKey] ?? EMPTY_DEF;
  const [draft, setDraft] = useState<Record<string, string>>(recordToDraft(def, record));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const editingId = record && typeof record.id === 'string' ? record.id : '';

  /** 切换到另一条记录 / 另一个模块时重置草稿，避免串数据 */
  useEffect(() => {
    setDraft(recordToDraft(def, record));
  }, [moduleKey, editingId]);

  const setField = (key: string, value: string): void => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const renderField = (field: FieldDef) => {
    const value = draft[field.key] ?? '';
    const label = `${labelOf(field.key)}（${field.key}）${field.optional ? ' · 可选' : ''}`;
    if (field.kind === 'select') {
      return (
        <label style={LABEL_STYLE} key={field.key}>
          {label}
          <select
            style={FIELD}
            value={value}
            onChange={(e) => setField(field.key, (e.currentTarget as HTMLSelectElement).value)}
          >
            {field.optional && <option value="">（未设置）</option>}
            {(field.options ?? []).map((option) => (
              <option value={option}>{option}</option>
            ))}
          </select>
        </label>
      );
    }
    if (field.kind === 'checkbox') {
      return (
        <label style={`${LABEL_STYLE};flex-direction:row;align-items:center;gap:6px`} key={field.key}>
          <input
            type="checkbox"
            checked={value === 'true'}
            onChange={(e) =>
              setField(field.key, (e.currentTarget as HTMLInputElement).checked ? 'true' : 'false')
            }
          />
          {label}
        </label>
      );
    }
    if (field.kind === 'textarea' || field.kind === 'json') {
      return (
        <label style={`${LABEL_STYLE};grid-column:1 / -1`} key={field.key}>
          {label}
          {field.kind === 'json' ? ' · JSON' : ''}
          <textarea
            style={`${FIELD};min-height:${field.kind === 'json' ? '110px' : '72px'}`}
            value={value}
            onInput={(e) => setField(field.key, (e.currentTarget as HTMLTextAreaElement).value)}
          />
        </label>
      );
    }
    return (
      <label style={LABEL_STYLE} key={field.key}>
        {label}
        <input
          style={FIELD}
          type={field.kind === 'number' ? 'number' : 'text'}
          value={value}
          placeholder={field.kind === 'list' ? '逗号分隔多个 id' : ''}
          onInput={(e) => setField(field.key, (e.currentTarget as HTMLInputElement).value)}
        />
      </label>
    );
  };

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError('');
    let payload: Record<string, unknown>;
    try {
      payload = draftToPayload(def, draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
      return;
    }
    const base = `/api/projects/${encodeURIComponent(projectId)}/modules/${encodeURIComponent(moduleKey)}`;
    try {
      const res = await fetch(editingId ? `${base}/${encodeURIComponent(editingId)}` : base, {
        method: editingId ? 'PUT' : 'POST',
        headers: { 'content-type': 'application/json', 'x-geo-token': readWriteToken() },
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok !== true) {
        const issues = Array.isArray(data.details)
          ? (data.details as { path?: string; message?: string }[])
              .map((i) => `${i.path || '(根)'}: ${i.message ?? ''}`)
              .join('；')
          : '';
        throw new Error(`${String(data.error ?? `HTTP ${res.status}`)}${issues ? `（${issues}）` : ''}`);
      }
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div class="panel" style="display:flex;flex-direction:column;gap:10px;margin:12px 0">
      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between">
        <b style="font-size:14px">{editingId ? `编辑记录：${editingId}` : `新增 ${moduleKey} 记录`}</b>
        <span style={HINT}>
          项目 <code class="mono">{projectId}</code> · 模块 <code class="mono">{moduleKey}</code>
        </span>
      </div>

      <div style="display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(210px,1fr))">
        {def.fields.map((field) => renderField(field))}
        {def.fields.length === 0 && (
          <div class="notice">
            该模块（<code>{moduleKey}</code>）暂无表单字段定义，请检查 src/lib/formFields.ts。
          </div>
        )}
      </div>

      <div style="display:flex;flex-wrap:wrap;gap:10px;align-items:center">
        <button style={BTN_PRIMARY} onClick={() => void submit()} disabled={busy}>
          {editingId ? '保存修改' : '创建记录'}
        </button>
        <button style={BTN} onClick={onCancel} disabled={busy}>
          取消
        </button>
        <span style={HINT}>fixture 固定为 false（真实数据）；写入需项目条内的 x-geo-token。</span>
        {error && <span style={ERR}>{error}</span>}
      </div>
    </div>
  );
}
