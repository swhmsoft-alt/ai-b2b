import { useRef, useState } from 'preact/hooks';
import { notifyRecordsChange, readWriteToken, setProjectId } from '../lib/project-context';

/**
 * 域名自动导入面板（V2 批次 2）：
 * 输入域名 / URL → POST /api/ingest/discover 探测站点画像与待抓取 URL 清单 →
 * 前端并发队列（2~3 并发 + 单页超时）逐个 POST /api/ingest/extract-page 入库五模块 →
 * 实时总进度 / 单页状态（排队 / 进行中 / 成功 / 失败 + 单页重试）/ 累计入库记录数，
 * 全部跑完或点击「完成」后广播切换 / 刷新事件，首页 KPI 与各模块列表立刻可见新数据。
 *
 * V3 批次 2：
 *   1) 「页面上限」下拉（40 / 100 / 200，默认 100）→ 透传 POST /api/ingest/discover 的 limit；
 *   2) 收录与引用自动体检分区：GET /api/projects/:id/modules/contents 拉清单 →
 *      并发队列（2/3 + 单页超时 + 停止 + 失败单条重试）逐条 POST /api/ingest/verify-content，
 *      实时展示进度 / indexed|not_indexed|blocked 与 cited 徽标 / 提醒，结束广播刷新首页 KPI。
 *
 * V4 批次 2：
 *   商业转化自动配置分区：复用 loadContents(pid) 拉 contents →
 *   并发队列（2/3 + 单条超时 60/120/180s + 停止 + 失败单条重试）逐条 POST /api/ingest/generate-action
 *   { projectId, contentId }，实时展示进度 / 已生成 / 跳过未引用 / 失败与每条 cta、landingUrl、SLA 24h 徽标，
 *   结束或点击「完成」后 refresh(pid) 广播刷新首页 KPI 与模块列表。
 */

export interface IngestPanelProps {
  /** 当前选中项目 id（空字符串 = 尚未选择项目） */
  currentProjectId: string;
  /** 新建项目并激活后的回调（父级重新拉项目列表并切换到该 id） */
  onProjectActivated?: (projectId: string) => void;
  /** 收起面板 */
  onClose?: () => void;
}

interface UrlItem {
  url: string;
  kind: 'core' | 'other';
  depth: number;
}

interface SiteProfile {
  name: string;
  websiteUrl: string;
  brandName: string;
  businessDescription: string;
  targetMarkets: string;
  targetCustomers: string;
  lang: string;
}

interface DiscoverResult {
  origin: string;
  source: string;
  truncated: boolean;
  total: number;
  coreCount: number;
  urls: UrlItem[];
  profile: SiteProfile;
}

interface Counts {
  entities: number;
  evidences: number;
  contents: number;
  demands: number;
  intents: number;
}

type PageState = 'idle' | 'queued' | 'running' | 'ok' | 'failed';

interface PageTask extends UrlItem {
  selected: boolean;
  state: PageState;
  error: string;
  warnings: string[];
}

interface ProjectDraft {
  name: string;
  websiteUrl: string;
  brandName: string;
  businessDescription: string;
  targetMarkets: string;
  targetCustomers: string;
}

const EMPTY_COUNTS: Counts = { entities: 0, evidences: 0, contents: 0, demands: 0, intents: 0 };

const COUNT_KEYS: { key: keyof Counts; label: string }[] = [
  { key: 'entities', label: 'entities 实体' },
  { key: 'evidences', label: 'evidences 事实' },
  { key: 'contents', label: 'contents 内容' },
  { key: 'demands', label: 'demands 需求' },
  { key: 'intents', label: 'intents 意图' },
];

const STATE_LABEL: Record<PageState, { text: string; color: string }> = {
  idle: { text: '待抓取', color: 'var(--muted)' },
  queued: { text: '排队中', color: 'var(--muted)' },
  running: { text: '进行中', color: '#0f766e' },
  ok: { text: '成功', color: '#15803d' },
  failed: { text: '失败', color: '#991b1b' },
};

const SOURCE_LABEL: Record<string, string> = {
  sitemap: 'sitemap.xml',
  'sitemap-index': 'sitemap-index',
  'homepage-links': '首页站内链接',
};

/** V3 批次 2：页面上限选项（与后端 INGEST_LIMITS.pageMax=200 对齐） */
const PAGE_LIMIT_OPTIONS = [40, 100, 200];

type VerifyState = 'idle' | 'queued' | 'running' | 'ok' | 'failed';

/** 单篇内容（contents 记录）的收录 + AI 引用体检任务 */
interface ContentTask {
  contentId: string;
  title: string;
  url: string;
  state: VerifyState;
  error: string;
  indexStatus: '' | 'indexed' | 'not_indexed' | 'blocked';
  cited: boolean | null;
  warnings: string[];
}

interface ContentRecord {
  id?: string;
  title?: string;
  url?: string;
}

interface VerifyContentResult {
  ok: true;
  contentId: string;
  indexation?: { id?: string; status?: string; issues?: string[]; aiBots?: unknown };
  citation?: { id?: string; cited?: boolean; platform?: string; query?: string; position?: string };
  warnings?: string[];
}

const VERIFY_STATE_LABEL: Record<VerifyState, { text: string; color: string }> = {
  idle: { text: '待检测', color: 'var(--muted)' },
  queued: { text: '排队中', color: 'var(--muted)' },
  running: { text: '检测中', color: '#0f766e' },
  ok: { text: '已检测', color: '#15803d' },
  failed: { text: '失败', color: '#991b1b' },
};

const INDEX_STATUS_LABEL: Record<string, { text: string; color: string }> = {
  indexed: { text: 'indexed', color: '#15803d' },
  not_indexed: { text: 'not_indexed', color: '#a16207' },
  blocked: { text: 'blocked', color: '#991b1b' },
};

/** V4 批次 2：商业转化自动配置（RFQ 承接动作）单条任务 */
type ActionState = 'idle' | 'queued' | 'running' | 'ok' | 'failed';

interface ActionTask {
  contentId: string;
  title: string;
  url: string;
  state: ActionState;
  error: string;
  /** 后端判定 citations 无 cited=true 引用 → 零写入跳过 */
  skipped: boolean;
  cta: string;
  landingUrl: string;
  slaHours: number;
  warnings: string[];
}

interface GenerateActionResult {
  ok: true;
  contentId?: string;
  cited?: boolean;
  skipped?: boolean;
  reason?: string;
  action?: { id?: string; cta?: string; landingUrl?: string; slaHours?: number; event?: string };
  warnings?: string[];
}

const ACTION_STATE_LABEL: Record<ActionState, { text: string; color: string }> = {
  idle: { text: '待生成', color: 'var(--muted)' },
  queued: { text: '排队中', color: 'var(--muted)' },
  running: { text: '生成中', color: '#0f766e' },
  ok: { text: '已完成', color: '#15803d' },
  failed: { text: '失败', color: '#991b1b' },
};

/** V5 批次 2：全局治理与度量自动生成（POST /api/ingest/generate-governance，单请求 4 模块） */
type GovernanceModuleKey = 'scenarios' | 'competitors' | 'compliance' | 'measurements';

interface GovernanceCounts {
  scenarios: number;
  competitors: number;
  compliance: number;
  measurements: number;
}

/** 后端 skippedModules：缺前置记录时对应模块跳过（零写入，不写假引用） */
type GovernanceSkippedModules = Record<GovernanceModuleKey, boolean>;

interface GovernanceResult {
  period: string;
  skipped: boolean;
  reason: string;
  counts: GovernanceCounts;
  skippedModules: GovernanceSkippedModules;
  warnings: string[];
}

interface GenerateGovernanceApiResult {
  ok: true;
  projectId?: string;
  skipped?: boolean;
  reason?: string;
  period?: string;
  counts?: Partial<GovernanceCounts>;
  skippedModules?: Partial<GovernanceSkippedModules>;
  warnings?: string[];
}

const GOVERNANCE_MODULES: { key: GovernanceModuleKey; label: string }[] = [
  { key: 'scenarios', label: 'scenarios 场景' },
  { key: 'competitors', label: 'competitors 竞品' },
  { key: 'compliance', label: 'compliance 合规' },
  { key: 'measurements', label: 'measurements 度量' },
];

const BTN =
  'padding:6px 10px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:inherit;font:inherit;font-size:13px;cursor:pointer';
const BTN_PRIMARY =
  'padding:6px 10px;border:1px solid var(--accent);border-radius:8px;background:var(--accent-strong,#0f766e);color:#fff;font:inherit;font-size:13px;cursor:pointer';
const FIELD =
  'padding:6px 8px;border:1px solid var(--line);border-radius:8px;background:var(--surface);color:inherit;font:inherit;font-size:13px;min-width:150px';
const LABEL_STYLE = 'display:flex;flex-direction:column;gap:4px;font-size:12px;color:var(--muted)';
const HINT = 'font-size:12px;color:var(--muted)';
const ERR = 'font-size:12px;color:#991b1b';
const PANEL_STYLE =
  'border:1px solid var(--line);border-radius:10px;padding:12px;background:var(--surface);display:flex;flex-direction:column;gap:12px';
const ROW_STYLE = 'display:flex;flex-wrap:wrap;gap:10px;align-items:center';
const CARD_STYLE = 'display:grid;gap:10px;grid-template-columns:repeat(auto-fit,minmax(180px,1fr))';
const STAT_STYLE =
  'display:flex;flex-direction:column;gap:4px;border:1px solid var(--line);border-radius:10px;padding:10px;background:var(--surface)';

export default function IngestPanel({ currentProjectId, onProjectActivated, onClose }: IngestPanelProps) {
  const [site, setSite] = useState('');
  const [discovering, setDiscovering] = useState(false);
  const [discoverError, setDiscoverError] = useState('');
  const [result, setResult] = useState<DiscoverResult | null>(null);
  const [tasks, setTasks] = useState<PageTask[]>([]);
  const [projectMode, setProjectMode] = useState<'current' | 'create'>('current');
  const [draft, setDraft] = useState<ProjectDraft>({
    name: '',
    websiteUrl: '',
    brandName: '',
    businessDescription: '',
    targetMarkets: '',
    targetCustomers: '',
  });
  const [concurrency, setConcurrency] = useState(2);
  const [timeoutSec, setTimeoutSec] = useState(120);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');
  const [totals, setTotals] = useState<Counts>({ ...EMPTY_COUNTS });
  const [activeProjectId, setActiveProjectId] = useState('');
  const [notice, setNotice] = useState('');
  const stopRef = useRef(false);
  // V3 批次 2：页面上限（默认 100，透传 POST /api/ingest/discover 的 limit）
  const [pageLimit, setPageLimit] = useState(100);
  // V3 批次 2：收录 / AI 引用自动体检队列
  const [verifyTasks, setVerifyTasks] = useState<ContentTask[]>([]);
  const [verifyRunning, setVerifyRunning] = useState(false);
  const [verifyConcurrency, setVerifyConcurrency] = useState(2);
  const [verifyTimeoutSec, setVerifyTimeoutSec] = useState(120);
  const [verifyError, setVerifyError] = useState('');
  const [verifyNotice, setVerifyNotice] = useState('');
  const verifyStopRef = useRef(false);
  // V4 批次 2：商业转化自动配置队列（POST /api/ingest/generate-action）
  const [actionTasks, setActionTasks] = useState<ActionTask[]>([]);
  const [actionRunning, setActionRunning] = useState(false);
  const [actionConcurrency, setActionConcurrency] = useState(2);
  const [actionTimeoutSec, setActionTimeoutSec] = useState(120);
  const [actionError, setActionError] = useState('');
  const [actionNotice, setActionNotice] = useState('');
  const actionStopRef = useRef(false);
  // V5 批次 2：全局治理与度量自动生成（POST /api/ingest/generate-governance，单次超时 180s）
  const [govRunning, setGovRunning] = useState(false);
  const [govError, setGovError] = useState('');
  const [govNotice, setGovNotice] = useState('');
  const [govResult, setGovResult] = useState<GovernanceResult | null>(null);

  const selectedCount = tasks.filter((task) => task.selected).length;
  const doneCount = tasks.filter((task) => task.selected && (task.state === 'ok' || task.state === 'failed')).length;
  const okCount = tasks.filter((task) => task.state === 'ok').length;
  const failedCount = tasks.filter((task) => task.state === 'failed').length;
  const progress = selectedCount === 0 ? 0 : Math.round((doneCount / selectedCount) * 100);
  const totalSum = COUNT_KEYS.reduce((sum, item) => sum + totals[item.key], 0);

  const verifyTotal = verifyTasks.length;
  const verifyDone = verifyTasks.filter((task) => task.state === 'ok' || task.state === 'failed').length;
  const verifyProgress = verifyTotal === 0 ? 0 : Math.round((verifyDone / verifyTotal) * 100);
  const indexedCount = verifyTasks.filter((task) => task.indexStatus === 'indexed').length;
  const notIndexedCount = verifyTasks.filter((task) => task.indexStatus === 'not_indexed').length;
  const blockedCount = verifyTasks.filter((task) => task.indexStatus === 'blocked').length;
  const citedCount = verifyTasks.filter((task) => task.cited === true).length;
  const verifyFailedCount = verifyTasks.filter((task) => task.state === 'failed').length;

  const actionTotal = actionTasks.length;
  const actionDone = actionTasks.filter((task) => task.state === 'ok' || task.state === 'failed').length;
  const actionProgress = actionTotal === 0 ? 0 : Math.round((actionDone / actionTotal) * 100);
  const generatedCount = actionTasks.filter((task) => task.state === 'ok' && !task.skipped).length;
  const skippedCount = actionTasks.filter((task) => task.state === 'ok' && task.skipped).length;
  const actionFailedCount = actionTasks.filter((task) => task.state === 'failed').length;

  const govTotal =
    govResult === null
      ? 0
      : GOVERNANCE_MODULES.reduce((sum, item) => sum + govResult.counts[item.key], 0);

  const setDraftField = (key: keyof ProjectDraft, value: string): void => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  };

  const toggle = (url: string, checked: boolean): void => {
    if (running) return;
    setTasks((prev) => prev.map((task) => (task.url === url ? { ...task, selected: checked } : task)));
  };

  const selectBy = (predicate: (task: PageTask) => boolean): void => {
    if (running) return;
    setTasks((prev) => prev.map((task) => ({ ...task, selected: predicate(task) })));
  };

  /** 带单页超时的 JSON POST（写接口统一携带 x-geo-token） */
  async function postJson<T>(url: string, body: unknown, timeoutMs: number): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-geo-token': readWriteToken() },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok !== true) {
        const details = Array.isArray(data.details)
          ? (data.details as { path?: string; message?: string }[])
              .map((item) => `${item.path ?? ''}${item.message ?? ''}`)
              .join('；')
          : '';
        throw new Error(`${String(data.error ?? `HTTP ${res.status}`)}${details ? `（${details}）` : ''}`);
      }
      return data as unknown as T;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）`);
      }
      throw err instanceof Error ? err : new Error(String(err));
    } finally {
      clearTimeout(timer);
    }
  }

  const discover = async (): Promise<void> => {
    const value = site.trim();
    if (value === '') {
      setDiscoverError('请输入域名或完整 URL');
      return;
    }
    setDiscovering(true);
    setDiscoverError('');
    setRunError('');
    setNotice('');
    try {
      const data = await postJson<DiscoverResult>('/api/ingest/discover', { site: value, limit: pageLimit }, 60_000);
      const urls = data.urls ?? [];
      setResult({
        origin: data.origin,
        source: data.source,
        truncated: data.truncated === true,
        total: data.total ?? urls.length,
        coreCount: data.coreCount ?? 0,
        urls,
        profile: data.profile,
      });
      setTasks(
        urls.map((item) => ({
          url: item.url,
          kind: item.kind,
          depth: item.depth,
          selected: item.kind === 'core',
          state: 'idle' as PageState,
          error: '',
          warnings: [],
        })),
      );
      setTotals({ ...EMPTY_COUNTS });
      setActiveProjectId('');
      setDraft({
        name: data.profile?.name ?? '',
        websiteUrl: data.profile?.websiteUrl ?? data.origin ?? '',
        brandName: data.profile?.brandName ?? '',
        businessDescription: data.profile?.businessDescription ?? '',
        targetMarkets: data.profile?.targetMarkets ?? '',
        targetCustomers: data.profile?.targetCustomers ?? '',
      });
      setProjectMode(currentProjectId ? 'current' : 'create');
    } catch (err) {
      setDiscoverError(err instanceof Error ? err.message : String(err));
    } finally {
      setDiscovering(false);
    }
  };

  const ensureProject = async (): Promise<string> => {
    if (projectMode === 'current') {
      if (!currentProjectId) throw new Error('当前未选中项目：请先在上方选择项目，或改用「用站点画像新建项目」');
      return currentProjectId;
    }
    if (draft.name.trim() === '') throw new Error('新建项目需要填写项目名称');
    const data = await postJson<{ project?: { id?: string; name?: string } }>(
      '/api/projects',
      { ...draft, status: 'active' },
      30_000,
    );
    const id = String(data.project?.id ?? '');
    if (id === '') throw new Error('新建项目未返回 id');
    setActiveProjectId(id);
    setProjectId(id);
    onProjectActivated?.(id);
    setNotice(`已新建项目并切换：${data.project?.name ?? id}`);
    return id;
  };

  const runPage = async (pid: string, url: string): Promise<void> => {
    setTasks((prev) => prev.map((task) => (task.url === url ? { ...task, state: 'running', error: '' } : task)));
    try {
      const data = await postJson<{ counts?: Partial<Counts>; warnings?: string[] }>(
        '/api/ingest/extract-page',
        { projectId: pid, url },
        timeoutSec * 1000,
      );
      const counts = data.counts ?? {};
      setTotals((prev) => ({
        entities: prev.entities + (counts.entities ?? 0),
        evidences: prev.evidences + (counts.evidences ?? 0),
        contents: prev.contents + (counts.contents ?? 0),
        demands: prev.demands + (counts.demands ?? 0),
        intents: prev.intents + (counts.intents ?? 0),
      }));
      setTasks((prev) =>
        prev.map((task) =>
          task.url === url ? { ...task, state: 'ok', error: '', warnings: data.warnings ?? [] } : task,
        ),
      );
    } catch (err) {
      setTasks((prev) =>
        prev.map((task) =>
          task.url === url
            ? { ...task, state: 'failed', error: err instanceof Error ? err.message : String(err) }
            : task,
        ),
      );
    }
  };

  /** 广播项目切换 + 记录变更：首页 KPI 与各模块列表立即重新拉取 */
  const refresh = (pid: string): void => {
    if (pid === '') return;
    setProjectId(pid);
    notifyRecordsChange(pid);
  };

  const start = async (): Promise<void> => {
    if (running || result === null) return;
    const picked = tasks.filter((task) => task.selected).map((task) => task.url);
    if (picked.length === 0) {
      setRunError('请至少勾选 1 个待抓取 URL');
      return;
    }
    setRunError('');
    setNotice('');
    setRunning(true);
    stopRef.current = false;
    let pid = '';
    try {
      pid = await ensureProject();
      setActiveProjectId(pid);
      setTasks((prev) =>
        prev.map((task) =>
          picked.includes(task.url)
            ? { ...task, state: 'queued' as PageState, error: '', warnings: [] }
            : task,
        ),
      );
      const queue = [...picked];
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < queue.length && !stopRef.current) {
          const url = queue[cursor] ?? '';
          cursor += 1;
          if (url === '') continue;
          await runPage(pid, url);
        }
      };
      await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, queue.length)) }, () => worker()));
      setTasks((prev) =>
        prev.map((task) => (task.state === 'queued' ? { ...task, state: 'idle' as PageState } : task)),
      );
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
      stopRef.current = false;
    }
    if (pid !== '') refresh(pid);
  };

  const retry = async (url: string): Promise<void> => {
    if (running) return;
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setRunError('当前未选中项目，无法重试');
      return;
    }
    setRunError('');
    setRunning(true);
    try {
      await runPage(pid, url);
    } finally {
      setRunning(false);
    }
    refresh(pid);
  };

  const finish = (): void => {
    const pid = activeProjectId || currentProjectId;
    refresh(pid);
    setNotice(pid === '' ? '未产生可刷新的项目数据' : `已广播刷新（项目 ${pid}）`);
    onClose?.();
  };

  // ───────── V3 批次 2：收录 + AI 引用自动体检队列 ─────────

  /** 读接口 GET（带超时，读接口公开、无需 x-geo-token） */
  async function getJson<T>(url: string, timeoutMs: number): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller.signal,
      });
      const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
      if (!res.ok || data.ok !== true) throw new Error(String(data.error ?? `HTTP ${res.status}`));
      return data as unknown as T;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`请求超时（${Math.round(timeoutMs / 1000)}s）`);
      }
      throw err instanceof Error ? err : new Error(String(err));
    } finally {
      clearTimeout(timer);
    }
  }

  /** 拉取当前项目的 contents 列表（GET /api/projects/:id/modules/contents） */
  const loadContents = async (pid: string): Promise<ContentTask[]> => {
    const data = await getJson<{ records?: ContentRecord[] }>(
      `/api/projects/${encodeURIComponent(pid)}/modules/contents`,
      30_000,
    );
    return (data.records ?? [])
      .map((record) => ({
        contentId: String(record.id ?? ''),
        title: String(record.title ?? '') || String(record.url ?? '') || String(record.id ?? ''),
        url: String(record.url ?? ''),
        state: 'idle' as VerifyState,
        error: '',
        indexStatus: '' as ContentTask['indexStatus'],
        cited: null,
        warnings: [],
      }))
      .filter((task) => task.contentId !== '');
  };

  /** 单篇内容体检：POST /api/ingest/verify-content（收录探测 + AI 引用诊断） */
  const runVerify = async (pid: string, contentId: string): Promise<void> => {
    setVerifyTasks((prev) =>
      prev.map((task) => (task.contentId === contentId ? { ...task, state: 'running', error: '' } : task)),
    );
    try {
      const data = await postJson<VerifyContentResult>(
        '/api/ingest/verify-content',
        { projectId: pid, contentId },
        verifyTimeoutSec * 1000,
      );
      const rawStatus = String(data.indexation?.status ?? '');
      const indexStatus = (
        rawStatus === 'indexed' || rawStatus === 'not_indexed' || rawStatus === 'blocked' ? rawStatus : ''
      ) as ContentTask['indexStatus'];
      setVerifyTasks((prev) =>
        prev.map((task) =>
          task.contentId === contentId
            ? {
                ...task,
                state: 'ok',
                error: '',
                indexStatus,
                cited: data.citation?.cited === true,
                warnings: data.warnings ?? [],
              }
            : task,
        ),
      );
    } catch (err) {
      setVerifyTasks((prev) =>
        prev.map((task) =>
          task.contentId === contentId
            ? { ...task, state: 'failed', error: err instanceof Error ? err.message : String(err) }
            : task,
        ),
      );
    }
  };

  /** 一键检测全部内容：拉 contents → 并发队列（2/3）+ 单页超时 + 可停止 */
  const startVerify = async (): Promise<void> => {
    if (verifyRunning) return;
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setVerifyError('当前未选中项目：请先在上方选择项目');
      return;
    }
    setVerifyError('');
    setVerifyNotice('');
    setVerifyRunning(true);
    verifyStopRef.current = false;
    try {
      const loaded = await loadContents(pid);
      if (loaded.length === 0) {
        setVerifyTasks([]);
        setVerifyError('当前项目 contents 为空：请先抓取站点内容');
        return;
      }
      setVerifyTasks(loaded.map((task) => ({ ...task, state: 'queued' as VerifyState })));
      const queue = loaded.map((task) => task.contentId);
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < queue.length && !verifyStopRef.current) {
          const contentId = queue[cursor] ?? '';
          cursor += 1;
          if (contentId === '') continue;
          await runVerify(pid, contentId);
        }
      };
      await Promise.all(
        Array.from({ length: Math.max(1, Math.min(verifyConcurrency, queue.length)) }, () => worker()),
      );
      setVerifyTasks((prev) =>
        prev.map((task) => (task.state === 'queued' ? { ...task, state: 'idle' as VerifyState } : task)),
      );
      setVerifyNotice(`体检队列已完成（项目 ${pid}）`);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message : String(err));
    } finally {
      setVerifyRunning(false);
      verifyStopRef.current = false;
    }
    refresh(pid);
  };

  const retryVerify = async (contentId: string): Promise<void> => {
    if (verifyRunning) return;
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setVerifyError('当前未选中项目，无法重试');
      return;
    }
    setVerifyError('');
    setVerifyRunning(true);
    try {
      await runVerify(pid, contentId);
    } finally {
      setVerifyRunning(false);
    }
    refresh(pid);
  };

  const finishVerify = (): void => {
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setVerifyNotice('未产生可刷新的项目数据');
      return;
    }
    refresh(pid);
    setVerifyNotice(`已广播刷新（项目 ${pid}）`);
  };

  // ───────── V4 批次 2：商业转化自动配置队列（RFQ 承接动作） ─────────

  /** 单条内容生成 RFQ 承接动作：POST /api/ingest/generate-action { projectId, contentId } */
  const runGenerateAction = async (pid: string, contentId: string): Promise<void> => {
    setActionTasks((prev) =>
      prev.map((task) => (task.contentId === contentId ? { ...task, state: 'running', error: '' } : task)),
    );
    try {
      const data = await postJson<GenerateActionResult>(
        '/api/ingest/generate-action',
        { projectId: pid, contentId },
        actionTimeoutSec * 1000,
      );
      const skipped = data.skipped === true;
      setActionTasks((prev) =>
        prev.map((task) =>
          task.contentId === contentId
            ? {
                ...task,
                state: 'ok',
                error: '',
                skipped,
                cta: String(data.action?.cta ?? ''),
                landingUrl: String(data.action?.landingUrl ?? ''),
                slaHours: Number(data.action?.slaHours ?? 0) || 24,
                warnings: data.warnings ?? [],
              }
            : task,
        ),
      );
    } catch (err) {
      setActionTasks((prev) =>
        prev.map((task) =>
          task.contentId === contentId
            ? { ...task, state: 'failed', error: err instanceof Error ? err.message : String(err) }
            : task,
        ),
      );
    }
  };

  /** 一键生成全部内容：复用 loadContents(pid) → 并发队列（2/3）+ 单条超时 + 可停止 */
  const startGenerateActions = async (): Promise<void> => {
    if (actionRunning) return;
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setActionError('当前未选中项目：请先在上方选择项目');
      return;
    }
    setActionError('');
    setActionNotice('');
    setActionRunning(true);
    actionStopRef.current = false;
    try {
      const loaded = await loadContents(pid);
      if (loaded.length === 0) {
        setActionTasks([]);
        setActionError('当前项目 contents 为空：请先抓取站点内容');
        return;
      }
      setActionTasks(
        loaded.map((task) => ({
          contentId: task.contentId,
          title: task.title,
          url: task.url,
          state: 'queued' as ActionState,
          error: '',
          skipped: false,
          cta: '',
          landingUrl: '',
          slaHours: 0,
          warnings: [],
        })),
      );
      const queue = loaded.map((task) => task.contentId);
      let cursor = 0;
      const worker = async (): Promise<void> => {
        while (cursor < queue.length && !actionStopRef.current) {
          const contentId = queue[cursor] ?? '';
          cursor += 1;
          if (contentId === '') continue;
          await runGenerateAction(pid, contentId);
        }
      };
      await Promise.all(
        Array.from({ length: Math.max(1, Math.min(actionConcurrency, queue.length)) }, () => worker()),
      );
      setActionTasks((prev) =>
        prev.map((task) => (task.state === 'queued' ? { ...task, state: 'idle' as ActionState } : task)),
      );
      setActionNotice(`RFQ 承接配置队列已完成（项目 ${pid}）`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setActionRunning(false);
      actionStopRef.current = false;
    }
    refresh(pid);
  };

  const retryGenerateAction = async (contentId: string): Promise<void> => {
    if (actionRunning) return;
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setActionError('当前未选中项目，无法重试');
      return;
    }
    setActionError('');
    setActionRunning(true);
    try {
      await runGenerateAction(pid, contentId);
    } finally {
      setActionRunning(false);
    }
    refresh(pid);
  };

  const finishGenerateActions = (): void => {
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setActionNotice('未产生可刷新的项目数据');
      return;
    }
    refresh(pid);
    setActionNotice(`已广播刷新（项目 ${pid}）`);
  };

  // ───────── V5 批次 2：全局治理与度量自动生成（单请求补齐剩余 4 模块） ─────────

  /** 一键生成治理与度量：POST /api/ingest/generate-governance { projectId }（单次超时 180s） */
  const startGovernance = async (): Promise<void> => {
    if (govRunning) return;
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setGovError('当前未选中项目：请先在上方选择项目');
      return;
    }
    setGovError('');
    setGovNotice('');
    setGovRunning(true);
    try {
      const data = await postJson<GenerateGovernanceApiResult>(
        '/api/ingest/generate-governance',
        { projectId: pid },
        180_000,
      );
      const counts = data.counts ?? {};
      const skippedModules = data.skippedModules ?? {};
      const view: GovernanceResult = {
        period: String(data.period ?? ''),
        skipped: data.skipped === true,
        reason: String(data.reason ?? ''),
        counts: {
          scenarios: Number(counts.scenarios ?? 0) || 0,
          competitors: Number(counts.competitors ?? 0) || 0,
          compliance: Number(counts.compliance ?? 0) || 0,
          measurements: Number(counts.measurements ?? 0) || 0,
        },
        skippedModules: {
          scenarios: skippedModules.scenarios === true,
          competitors: skippedModules.competitors === true,
          compliance: skippedModules.compliance === true,
          measurements: skippedModules.measurements === true,
        },
        warnings: Array.isArray(data.warnings) ? data.warnings.map((item) => String(item)) : [],
      };
      setGovResult(view);
      const total =
        view.counts.scenarios + view.counts.competitors + view.counts.compliance + view.counts.measurements;
      setGovNotice(
        view.skipped
          ? `本轮零写入（${view.reason || 'nothing-to-write'}）· 项目 ${pid}`
          : `已写入 ${total} 条治理与度量记录（${view.period || '—'}）· 项目 ${pid}`,
      );
      refresh(pid);
    } catch (err) {
      setGovError(err instanceof Error ? err.message : String(err));
    } finally {
      setGovRunning(false);
    }
  };

  /** 成功后点击「完成」：再次广播刷新，首页实时 KPI 看板 12 / 12 全模块对齐 */
  const finishGovernance = (): void => {
    const pid = activeProjectId || currentProjectId;
    if (pid === '') {
      setGovNotice('未产生可刷新的项目数据');
      return;
    }
    refresh(pid);
    setGovNotice(`已广播刷新（项目 ${pid}）：首页 KPI 看板 12 / 12 全模块对齐`);
  };

  return (
    <div style="display:flex;flex-direction:column;gap:12px">
    <div style={PANEL_STYLE}>
      <div style={ROW_STYLE}>
        <span class="mono" style={HINT}>
          域名自动导入
        </span>
        <input
          style={FIELD}
          placeholder="example.com 或 https://example.com/path"
          value={site}
          disabled={running || discovering}
          onInput={(e) => setSite((e.currentTarget as HTMLInputElement).value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !running && !discovering) void discover();
          }}
        />
        <button style={BTN_PRIMARY} onClick={() => void discover()} disabled={running || discovering}>
          {discovering ? '探测中…' : '探测站点'}
        </button>
        <label style={LABEL_STYLE}>
          页面上限
          <select
            style={FIELD}
            value={String(pageLimit)}
            disabled={running || discovering}
            onChange={(e) => setPageLimit(Number.parseInt((e.currentTarget as HTMLSelectElement).value, 10))}
          >
            {PAGE_LIMIT_OPTIONS.map((option) => (
              <option value={String(option)}>{option}</option>
            ))}
          </select>
        </label>
        <button
          style={BTN}
          onClick={() => {
            stopRef.current = true;
          }}
          disabled={!running}
        >
          停止队列
        </button>
        <button style={BTN} onClick={finish}>
          完成
        </button>
        <span style={HINT}>写入令牌取自项目条 x-geo-token</span>
      </div>

      {discoverError !== '' && <span style={ERR}>{discoverError}</span>}
      {runError !== '' && <span style={ERR}>{runError}</span>}
      {notice !== '' && <span style={HINT}>{notice}</span>}

      {result === null && (
        <p style={HINT}>
          输入域名后点击「探测站点」：自动读取 sitemap.xml / 首页站内链接，生成站点画像与待抓取 URL 清单（默认全选核心页）。
        </p>
      )}

      {result !== null && (
        <div style="display:flex;flex-direction:column;gap:12px">
          <div style={CARD_STYLE}>
            <div style={STAT_STYLE}>
              <span style={HINT}>探测来源</span>
              <b class="mono" style="font-size:13px">
                {SOURCE_LABEL[result.source] ?? result.source}
              </b>
              <span style={HINT}>
                共 {result.total} 条 · 核心页 {result.coreCount}
                {result.truncated ? ' · 已按上限截断' : ''}
              </span>
            </div>
            <div style={STAT_STYLE}>
              <span style={HINT}>站点名称</span>
              <b style="font-size:13px">{result.profile?.name || '—'}</b>
              <span class="mono" style={HINT}>
                {result.origin}
              </span>
            </div>
            <div style={STAT_STYLE}>
              <span style={HINT}>品牌 / 语言</span>
              <b style="font-size:13px">{result.profile?.brandName || '—'}</b>
              <span style={HINT}>语言：{result.profile?.lang || '未声明'}</span>
            </div>
            <div style={STAT_STYLE}>
              <span style={HINT}>目标市场</span>
              <b style="font-size:13px">{result.profile?.targetMarkets || '—'}</b>
              <span style="font-size:12px;color:var(--muted);max-height:52px;overflow:hidden">
                {result.profile?.businessDescription || '无 description 元信息'}
              </span>
            </div>
          </div>
          <div style={ROW_STYLE}>
            <span class="mono" style={HINT}>
              导入目标
            </span>
            <label style="display:flex;gap:6px;align-items:center;font-size:13px">
              <input
                type="radio"
                checked={projectMode === 'current'}
                disabled={running}
                onChange={() => setProjectMode('current')}
              />
              导入到当前选中项目
              <span class="mono" style={HINT}>
                {currentProjectId || '（未选择）'}
              </span>
            </label>
            <label style="display:flex;gap:6px;align-items:center;font-size:13px">
              <input
                type="radio"
                checked={projectMode === 'create'}
                disabled={running}
                onChange={() => setProjectMode('create')}
              />
              用站点画像新建项目
            </label>
          </div>

          {projectMode === 'create' && (
            <div style={CARD_STYLE}>
              <label style={LABEL_STYLE}>
                项目名称 *
                <input
                  style={FIELD}
                  value={draft.name}
                  disabled={running}
                  onInput={(e) => setDraftField('name', (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <label style={LABEL_STYLE}>
                官网 URL
                <input
                  style={FIELD}
                  value={draft.websiteUrl}
                  disabled={running}
                  onInput={(e) => setDraftField('websiteUrl', (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <label style={LABEL_STYLE}>
                品牌名
                <input
                  style={FIELD}
                  value={draft.brandName}
                  disabled={running}
                  onInput={(e) => setDraftField('brandName', (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <label style={LABEL_STYLE}>
                目标市场
                <input
                  style={FIELD}
                  value={draft.targetMarkets}
                  disabled={running}
                  onInput={(e) => setDraftField('targetMarkets', (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <label style={LABEL_STYLE}>
                目标客户
                <input
                  style={FIELD}
                  value={draft.targetCustomers}
                  disabled={running}
                  onInput={(e) => setDraftField('targetCustomers', (e.currentTarget as HTMLInputElement).value)}
                />
              </label>
              <label style={`${LABEL_STYLE};grid-column:1 / -1`}>
                业务说明
                <textarea
                  style={`${FIELD};min-height:56px`}
                  value={draft.businessDescription}
                  disabled={running}
                  onInput={(e) => setDraftField('businessDescription', (e.currentTarget as HTMLTextAreaElement).value)}
                />
              </label>
            </div>
          )}

          <div style={ROW_STYLE}>
            <button style={BTN} onClick={() => selectBy((task) => task.kind === 'core')} disabled={running}>
              仅核心页
            </button>
            <button style={BTN} onClick={() => selectBy(() => true)} disabled={running}>
              全选
            </button>
            <button style={BTN} onClick={() => selectBy(() => false)} disabled={running}>
              清空
            </button>
            <label style={LABEL_STYLE}>
              并发数
              <select
                style={FIELD}
                value={String(concurrency)}
                disabled={running}
                onChange={(e) => setConcurrency(Number.parseInt((e.currentTarget as HTMLSelectElement).value, 10))}
              >
                <option value="2">2</option>
                <option value="3">3</option>
              </select>
            </label>
            <label style={LABEL_STYLE}>
              单页超时（秒）
              <select
                style={FIELD}
                value={String(timeoutSec)}
                disabled={running}
                onChange={(e) => setTimeoutSec(Number.parseInt((e.currentTarget as HTMLSelectElement).value, 10))}
              >
                <option value="60">60</option>
                <option value="120">120</option>
                <option value="180">180</option>
              </select>
            </label>
            <button style={BTN_PRIMARY} onClick={() => void start()} disabled={running || discovering || selectedCount === 0}>
              {running ? '队列运行中…' : `开始抓取（${selectedCount} 页）`}
            </button>
            <span style={HINT}>
              成功 {okCount} · 失败 {failedCount} · 已勾选 {selectedCount}/{tasks.length}
            </span>
          </div>

          <div style="display:flex;flex-direction:column;gap:6px">
            <div style="height:8px;border-radius:999px;background:var(--line);overflow:hidden">
              <div
                style={`height:100%;width:${progress}%;background:var(--accent-strong,#0f766e);transition:width .2s`}
              />
            </div>
            <span style={HINT}>
              总进度 {doneCount}/{selectedCount}（{progress}%）· 累计自动入库 {totalSum} 条
            </span>
          </div>

          <div style={CARD_STYLE}>
            {COUNT_KEYS.map((item) => (
              <div style={STAT_STYLE}>
                <span style={HINT}>{item.label}</span>
                <b class="mono" style="font-size:18px">
                  {totals[item.key]}
                </b>
              </div>
            ))}
          </div>

          <div style="display:flex;flex-direction:column;gap:6px;max-height:360px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px">
            {tasks.map((task) => (
              <div style="display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:8px;padding:6px 8px">
                <input
                  type="checkbox"
                  checked={task.selected}
                  disabled={running || task.state === 'ok'}
                  onChange={(e) => toggle(task.url, (e.currentTarget as HTMLInputElement).checked)}
                />
                <span
                  class="mono"
                  style={`font-size:11px;padding:1px 6px;border-radius:999px;border:1px solid var(--line);color:${
                    task.kind === 'core' ? '#0f766e' : 'var(--muted)'
                  }`}
                >
                  {task.kind}
                </span>
                <span
                  class="mono"
                  style="font-size:12px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                  title={task.url}
                >
                  {task.url}
                </span>
                <span style={`font-size:12px;color:${STATE_LABEL[task.state].color}`}>
                  {STATE_LABEL[task.state].text}
                </span>
                {task.state === 'failed' && (
                  <span
                    style={`${ERR};max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`}
                    title={task.error}
                  >
                    {task.error}
                  </span>
                )}
                {task.state === 'failed' && (
                  <button style={BTN} onClick={() => void retry(task.url)} disabled={running}>
                    重试
                  </button>
                )}
                {task.state === 'ok' && task.warnings.length > 0 && (
                  <span style={HINT} title={task.warnings.join('；')}>
                    {task.warnings.length} 条提醒
                  </span>
                )}
              </div>
            ))}
            {tasks.length === 0 && <span style={HINT}>该站点未发现可抓取 URL</span>}
          </div>

        </div>
      )}
    </div>

    {/* ───── V3 批次 2：收录与引用自动体检（检测当前项目 contents） ───── */}
    <div style={PANEL_STYLE}>
      <div style={ROW_STYLE}>
        <span class="mono" style={HINT}>
          收录与引用自动体检（检测当前项目 contents）
        </span>
        <button style={BTN_PRIMARY} onClick={() => void startVerify()} disabled={verifyRunning}>
          {verifyRunning ? '体检队列运行中…' : '一键检测全部内容（收录 + AI 引用）'}
        </button>
        <button
          style={BTN}
          onClick={() => {
            verifyStopRef.current = true;
          }}
          disabled={!verifyRunning}
        >
          停止体检
        </button>
        <button style={BTN} onClick={finishVerify}>
          完成
        </button>
        <label style={LABEL_STYLE}>
          并发数
          <select
            style={FIELD}
            value={String(verifyConcurrency)}
            disabled={verifyRunning}
            onChange={(e) => setVerifyConcurrency(Number.parseInt((e.currentTarget as HTMLSelectElement).value, 10))}
          >
            <option value="2">2</option>
            <option value="3">3</option>
          </select>
        </label>
        <label style={LABEL_STYLE}>
          单页超时（秒）
          <select
            style={FIELD}
            value={String(verifyTimeoutSec)}
            disabled={verifyRunning}
            onChange={(e) => setVerifyTimeoutSec(Number.parseInt((e.currentTarget as HTMLSelectElement).value, 10))}
          >
            <option value="60">60</option>
            <option value="120">120</option>
            <option value="180">180</option>
          </select>
        </label>
        <span style={HINT}>项目：{activeProjectId || currentProjectId || '（未选择）'}</span>
      </div>

      {verifyError !== '' && <span style={ERR}>{verifyError}</span>}
      {verifyNotice !== '' && <span style={HINT}>{verifyNotice}</span>}

      {verifyTasks.length === 0 && verifyError === '' && (
        <p style={HINT}>
          点击「一键检测全部内容」：自动拉取当前项目 contents，逐条 POST /api/ingest/verify-content 探测真实收录状态（HTTP 状态 / meta robots / canonical / robots.txt 对 AI 爬虫放行），并做一轮 AI 引用基线诊断，结果幂等写入 indexations / citations。
        </p>
      )}

      {verifyTasks.length > 0 && (
        <div style="display:flex;flex-direction:column;gap:10px">
          <div style="display:flex;flex-direction:column;gap:6px">
            <div style="height:8px;border-radius:999px;background:var(--line);overflow:hidden">
              <div
                style={`height:100%;width:${verifyProgress}%;background:var(--accent-strong,#0f766e);transition:width .2s`}
              />
            </div>
            <span style={HINT}>
              体检进度 {verifyDone}/{verifyTotal}（{verifyProgress}%）· indexed {indexedCount} · not_indexed{' '}
              {notIndexedCount} · blocked {blockedCount} · cited {citedCount} · 失败 {verifyFailedCount}
            </span>
          </div>

          <div style="display:flex;flex-direction:column;gap:6px;max-height:360px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px">
            {verifyTasks.map((task) => (
              <div style="display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:8px;padding:6px 8px">
                <span class="mono" style="font-size:11px;color:var(--muted)" title={task.contentId}>
                  {task.contentId}
                </span>
                <span
                  style="font-size:12px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                  title={task.url || task.title}
                >
                  {task.title || task.url || '（无标题）'}
                </span>
                <span style={`font-size:12px;color:${VERIFY_STATE_LABEL[task.state].color}`}>
                  {VERIFY_STATE_LABEL[task.state].text}
                </span>
                {task.indexStatus !== '' && (
                  <span
                    class="mono"
                    style={`font-size:11px;padding:1px 6px;border-radius:999px;border:1px solid var(--line);color:${
                      INDEX_STATUS_LABEL[task.indexStatus]?.color ?? 'var(--muted)'
                    }`}
                  >
                    {INDEX_STATUS_LABEL[task.indexStatus]?.text ?? task.indexStatus}
                  </span>
                )}
                {task.cited !== null && (
                  <span
                    class="mono"
                    style={`font-size:11px;padding:1px 6px;border-radius:999px;border:1px solid var(--line);color:${
                      task.cited ? '#15803d' : '#a16207'
                    }`}
                  >
                    {task.cited ? 'cited: true' : 'cited: false'}
                  </span>
                )}
                {task.state === 'failed' && (
                  <span
                    style={`${ERR};max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`}
                    title={task.error}
                  >
                    {task.error}
                  </span>
                )}
                {task.state === 'failed' && (
                  <button style={BTN} onClick={() => void retryVerify(task.contentId)} disabled={verifyRunning}>
                    重试
                  </button>
                )}
                {task.state === 'ok' && task.warnings.length > 0 && (
                  <span style={HINT} title={task.warnings.join('；')}>
                    {task.warnings.length} 条提醒
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>

    {/* ───── V4 批次 2：商业转化自动配置（为高推荐内容生成 RFQ 承接动作） ───── */}
    <div style={PANEL_STYLE}>
      <div style={ROW_STYLE}>
        <span class="mono" style={HINT}>
          商业转化自动配置（为高推荐内容生成 RFQ 承接动作）
        </span>
        <button style={BTN_PRIMARY} onClick={() => void startGenerateActions()} disabled={actionRunning}>
          {actionRunning ? '生成队列运行中…' : '一键生成全部内容（RFQ 承接配置）'}
        </button>
        <button
          style={BTN}
          onClick={() => {
            actionStopRef.current = true;
          }}
          disabled={!actionRunning}
        >
          停止生成
        </button>
        <button style={BTN} onClick={finishGenerateActions}>
          完成
        </button>
        <label style={LABEL_STYLE}>
          并发数
          <select
            style={FIELD}
            value={String(actionConcurrency)}
            disabled={actionRunning}
            onChange={(e) => setActionConcurrency(Number.parseInt((e.currentTarget as HTMLSelectElement).value, 10))}
          >
            <option value="2">2</option>
            <option value="3">3</option>
          </select>
        </label>
        <label style={LABEL_STYLE}>
          单条超时（秒）
          <select
            style={FIELD}
            value={String(actionTimeoutSec)}
            disabled={actionRunning}
            onChange={(e) => setActionTimeoutSec(Number.parseInt((e.currentTarget as HTMLSelectElement).value, 10))}
          >
            <option value="60">60</option>
            <option value="120">120</option>
            <option value="180">180</option>
          </select>
        </label>
        <span style={HINT}>项目：{activeProjectId || currentProjectId || '（未选择）'}</span>
      </div>

      {actionError !== '' && <span style={ERR}>{actionError}</span>}
      {actionNotice !== '' && <span style={HINT}>{actionNotice}</span>}

      {actionTasks.length === 0 && actionError === '' && (
        <p style={HINT}>
          点击「一键生成全部内容」：拉取当前项目 contents，逐条 POST /api/ingest/generate-action，仅为 citations 已引用（cited=true）的内容生成定制 CTA、真实探测的询盘 landingUrl、SLA 24h 与 5 步 rfqFunnel，幂等写入 actions；未被引用内容自动跳过（零写入）。
        </p>
      )}

      {actionTasks.length > 0 && (
        <div style="display:flex;flex-direction:column;gap:10px">
          <div style="display:flex;flex-direction:column;gap:6px">
            <div style="height:8px;border-radius:999px;background:var(--line);overflow:hidden">
              <div
                style={`height:100%;width:${actionProgress}%;background:var(--accent-strong,#0f766e);transition:width .2s`}
              />
            </div>
            <span style={HINT}>
              生成进度 {actionDone}/{actionTotal}（{actionProgress}%）· 已生成 {generatedCount} · 跳过未引用{' '}
              {skippedCount} · 失败 {actionFailedCount}
            </span>
          </div>

          <div style="display:flex;flex-direction:column;gap:6px;max-height:360px;overflow:auto;border:1px solid var(--line);border-radius:10px;padding:8px">
            {actionTasks.map((task) => (
              <div style="display:flex;gap:8px;align-items:center;border:1px solid var(--line);border-radius:8px;padding:6px 8px">
                <span class="mono" style="font-size:11px;color:var(--muted)" title={task.contentId}>
                  {task.contentId}
                </span>
                <span
                  style="font-size:12px;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                  title={task.url || task.title}
                >
                  {task.title || task.url || '（无标题）'}
                </span>
                <span style={`font-size:12px;color:${ACTION_STATE_LABEL[task.state].color}`}>
                  {ACTION_STATE_LABEL[task.state].text}
                </span>
                {task.state === 'ok' && task.skipped && (
                  <span
                    class="mono"
                    style="font-size:11px;padding:1px 6px;border-radius:999px;border:1px solid var(--line);color:#a16207"
                  >
                    未被引用 · 跳过
                  </span>
                )}
                {task.state === 'ok' && !task.skipped && task.cta !== '' && (
                  <span
                    style="font-size:12px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                    title={task.cta}
                  >
                    CTA：{task.cta}
                  </span>
                )}
                {task.state === 'ok' && !task.skipped && task.landingUrl !== '' && (
                  <span
                    class="mono"
                    style="font-size:11px;color:var(--muted);max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap"
                    title={task.landingUrl}
                  >
                    {task.landingUrl}
                  </span>
                )}
                {task.state === 'ok' && !task.skipped && (
                  <span
                    class="mono"
                    style="font-size:11px;padding:1px 6px;border-radius:999px;border:1px solid var(--line);color:#0f766e"
                  >
                    SLA {task.slaHours}h
                  </span>
                )}
                {task.state === 'failed' && (
                  <span
                    style={`${ERR};max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap`}
                    title={task.error}
                  >
                    {task.error}
                  </span>
                )}
                {task.state === 'failed' && (
                  <button style={BTN} onClick={() => void retryGenerateAction(task.contentId)} disabled={actionRunning}>
                    重试
                  </button>
                )}
                {task.state === 'ok' && task.warnings.length > 0 && (
                  <span style={HINT} title={task.warnings.join('；')}>
                    {task.warnings.length} 条提醒
                  </span>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>

    {/* ───── V5 批次 2：全局治理与度量自动生成（补齐剩余 4 模块） ───── */}
    <div style={PANEL_STYLE}>
      <div style={ROW_STYLE}>
        <span class="mono" style={HINT}>
          全局治理与度量自动生成（补齐剩余 4 模块）
        </span>
        <button style={BTN_PRIMARY} onClick={() => void startGovernance()} disabled={govRunning}>
          {govRunning
            ? '生成中…'
            : '一键生成治理与度量（scenarios / competitors / compliance / measurements）'}
        </button>
        <button style={BTN} onClick={finishGovernance}>
          完成
        </button>
        <span style={HINT}>项目：{activeProjectId || currentProjectId || '（未选择）'}</span>
      </div>

      {govError !== '' && (
        <div style={ROW_STYLE}>
          <span style={ERR}>生成失败：{govError}</span>
          <button style={BTN} onClick={() => void startGovernance()} disabled={govRunning}>
            重试
          </button>
        </div>
      )}
      {govNotice !== '' && <span style={HINT}>{govNotice}</span>}

      {govResult === null && govError === '' && (
        <p style={HINT}>
          点击「一键生成治理与度量」：单次 POST /api/ingest/generate-governance，一次提炼 scenarios / competitors /
          compliance 并确定性生成当前月度 measurements 基线，4 模块在同一事务内幂等写入；缺少前置记录的模块自动跳过（skipped，零写入、不写假引用）。写入成功后自动广播刷新，首页实时 KPI 看板达成 12 / 12 全模块健康绿灯。
        </p>
      )}

      {govResult !== null && (
        <div style="display:flex;flex-direction:column;gap:10px">
          <div style={CARD_STYLE}>
            {GOVERNANCE_MODULES.map((item) => (
              <div style={STAT_STYLE}>
                <span style={HINT}>{item.label}</span>
                <b
                  class="mono"
                  style={`font-size:16px;color:${govResult.skippedModules[item.key] ? '#a16207' : '#15803d'}`}
                >
                  {govResult.counts[item.key]} 条
                </b>
                <span class="mono" style={HINT}>
                  {govResult.skippedModules[item.key]
                    ? 'skipped · 已跳过（零写入）'
                    : `写入 ${govResult.counts[item.key]} 条`}
                </span>
              </div>
            ))}
          </div>

          <span style={HINT}>
            统计周期：{govResult.period || '—'} · 4 模块合计写入 {govTotal} 条
          </span>

          {govResult.skipped && (
            <span class="mono" style="font-size:12px;color:#a16207">
              skipped: true · 本轮零写入（{govResult.reason || 'nothing-to-write'}）
            </span>
          )}

          {govResult.warnings.length > 0 && (
            <div style="display:flex;flex-direction:column;gap:6px;border:1px solid var(--line);border-radius:10px;padding:8px">
              <span class="mono" style={HINT}>
                warnings（{govResult.warnings.length}）
              </span>
              {govResult.warnings.map((item) => (
                <span style="font-size:12px;color:#a16207">· {item}</span>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
    </div>
  );
}
