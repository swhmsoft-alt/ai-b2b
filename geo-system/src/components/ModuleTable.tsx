import { useMemo, useState } from 'preact/hooks';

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

const text = (value: unknown): string => {
  if (value === null || value === undefined || value === '') return '—';
  if (Array.isArray(value)) return value.length ? value.join(', ') : '—';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
};

export default function ModuleTable({ moduleKey, rows, columns }: Props) {
  const [q, setQ] = useState('');
  const [realOnly, setRealOnly] = useState(false);
  const [sortKey, setSortKey] = useState<string | null>(null);
  const [sortAsc, setSortAsc] = useState(true);

  const fixtureCount = useMemo(() => rows.filter((r) => r.fixture).length, [rows]);

  const view = useMemo(() => {
    const kw = q.trim().toLowerCase();
    let list = rows.filter((row) => {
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
  }, [rows, q, realOnly, sortKey, sortAsc, columns]);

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
          {view.length} / {rows.length} 条{fixtureCount > 0 ? `（演示 ${fixtureCount}）` : ''}
        </span>
      </div>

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
            </tr>
          </thead>
          <tbody>
            {view.map((row) => (
              <tr>
                <td class="mono">
                  <a href={`/m/${moduleKey}/${row.id}/`} style="color:var(--accent-strong)">
                    {row.id}
                  </a>
                </td>
                {columns.map((c) => (
                  <td class={text(row[c.key]) === '—' ? 'dim' : undefined}>{text(row[c.key])}</td>
                ))}
                <td class="mono">
                  {row.fixture ? <span class="tag warn">演示</span> : <span class="tag">真实</span>}
                </td>
              </tr>
            ))}
            {view.length === 0 && (
              <tr>
                <td colSpan={columns.length + 2} class="dim" style="padding:18px">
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
