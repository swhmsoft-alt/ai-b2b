/**
 * 当前项目上下文（批次 2 金丝雀配套模块）。
 * 规则：URL ?p=<id> 优先，localStorage: geo-current-project 兜底；
 * 切换时广播 window 事件 geo:project-change，页面内其它客户端组件监听后重新拉取，避免串数据。
 * 写接口令牌 GEO_WRITE_TOKEN 不随页面下发，由用户在项目条内输入后存 localStorage。
 */

export const PROJECT_KEY = 'geo-current-project';
export const WRITE_TOKEN_KEY = 'geo-write-token';
export const PROJECT_EVENT = 'geo:project-change';

const safeGet = (key: string): string => {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(key) ?? '';
  } catch {
    return '';
  }
};

/** 当前项目 ID：URL ?p= 优先，其次 localStorage */
export const readProjectId = (): string => {
  if (typeof window === 'undefined') return '';
  try {
    const fromUrl = new URL(window.location.href).searchParams.get('p');
    if (fromUrl && fromUrl.trim()) return fromUrl.trim();
  } catch {
    /* URL 解析失败时退回 localStorage */
  }
  return safeGet(PROJECT_KEY).trim();
};

/** 写入当前项目 ID 并广播（空字符串 = 取消选择） */
export const setProjectId = (id: string): void => {
  if (typeof window === 'undefined') return;
  const value = id.trim();
  try {
    if (value) window.localStorage.setItem(PROJECT_KEY, value);
    else window.localStorage.removeItem(PROJECT_KEY);
  } catch {
    /* localStorage 不可用时仅依赖 URL */
  }
  try {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set('p', value);
    else url.searchParams.delete('p');
    window.history.replaceState(null, '', url.toString());
  } catch {
    /* history 不可用时跳过 */
  }
  window.dispatchEvent(new CustomEvent(PROJECT_EVENT, { detail: { projectId: value } }));
};

export const readWriteToken = (): string => safeGet(WRITE_TOKEN_KEY).trim();

export const setWriteToken = (token: string): void => {
  if (typeof window === 'undefined') return;
  try {
    const value = token.trim();
    if (value) window.localStorage.setItem(WRITE_TOKEN_KEY, value);
    else window.localStorage.removeItem(WRITE_TOKEN_KEY);
  } catch {
    /* 忽略存储失败 */
  }
};

/** 监听项目切换，返回解绑函数 */
export const onProjectChange = (handler: (projectId: string) => void): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<{ projectId?: string }>).detail;
    handler(String(detail?.projectId ?? ''));
  };
  window.addEventListener(PROJECT_EVENT, listener);
  return () => window.removeEventListener(PROJECT_EVENT, listener);
};

export const RECORDS_EVENT = 'geo:records-change';

/** 广播「项目记录已变更」（自动导入 / 批量写入完成后调用，触发 KPI 与模块列表重新拉取） */
export const notifyRecordsChange = (projectId?: string): void => {
  if (typeof window === 'undefined') return;
  const id = (projectId ?? readProjectId()).trim();
  window.dispatchEvent(new CustomEvent(RECORDS_EVENT, { detail: { projectId: id } }));
};

/** 监听记录变更，返回解绑函数 */
export const onRecordsChange = (handler: (projectId: string) => void): (() => void) => {
  if (typeof window === 'undefined') return () => {};
  const listener = (event: Event): void => {
    const detail = (event as CustomEvent<{ projectId?: string }>).detail;
    handler(String(detail?.projectId ?? ''));
  };
  window.addEventListener(RECORDS_EVENT, listener);
  return () => window.removeEventListener(RECORDS_EVENT, listener);
};
