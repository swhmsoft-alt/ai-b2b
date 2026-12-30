/**
 * /on-page-seo-tools/ · Worker 版取页（Cloudflare Pages Functions）
 *
 * 与 seo-audit 的 lib/page-source.ts 同口径：10s 超时 / 2MB 上限 / ≤5 跳重定向 /
 * 固定 UA / 仅 http(s) / 仅 GET / 不带 cookie / SSRF 拦截（本机与内网）。
 * 差异：Workers 无 fs 与 dns，因此只走 fetch（不做本地 dist 读取）。
 */

export interface WorkerFetchOk {
  ok: true;
  html: string;
  finalUrl: string;
  bytes: number;
}
export interface WorkerFetchErr {
  ok: false;
  code: string;
  message: string;
}
export type WorkerFetchResult = WorkerFetchOk | WorkerFetchErr;

const LIMITS = { timeoutMs: 10_000, maxBytes: 2 * 1024 * 1024, maxRedirects: 5 };
const UA = 'Internal-SEO-Audit/2.0 (+internal)';

const fail = (code: string, message: string): WorkerFetchErr => ({ ok: false, code, message });

/** 私有/保留 IPv4 段 */
function isPrivateV4(host: string): boolean {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (m === null) return false;
  const a = Number(m[1]);
  const b = Number(m[2]);
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

/** 主机安全校验：返回 null 表示通过，否则返回中文原因 */
export function checkHost(host: string): string | null {
  const h = host.toLowerCase();
  if (h === '') return '主机为空';
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.internal')) {
    return `主机 ${h} 属于本机/内网地址，已拦截（SSRF 防护）`;
  }
  if (h.includes(':') || h.startsWith('[')) {
    return `IPv6 字面量主机 ${h} 已拦截（SSRF 防护）`;
  }
  if (isPrivateV4(h)) return `主机 ${h} 属于内网地址，已拦截（SSRF 防护）`;
  if (!h.includes('.')) return `主机 ${h} 不是合法域名（需含点号）`;
  return null;
}

/** 站内路径规范化：以 / 开头、以 / 结尾 */
export function normalizePath(input: string): string {
  const trimmed = input.trim();
  if (trimmed === '') return '/';
  const withoutOrigin = trimmed.replace(/^https?:\/\/[^/]+/i, '');
  const withLead = withoutOrigin.startsWith('/') ? withoutOrigin : `/${withoutOrigin}`;
  const collapsed = withLead.replace(/\/{2,}/g, '/');
  return collapsed.endsWith('/') ? collapsed : `${collapsed}/`;
}

/** 把「站点（域名 / URL）」+「路径」拼成目标 URL */
export function resolveTarget(
  siteInput: string,
  pathInput: string,
): { ok: true; url: string } | WorkerFetchErr {
  const raw = siteInput.trim();
  if (raw === '') return fail('SITE_NOT_ALLOWED', '站点不能为空（填域名或完整 URL）');
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return fail('SITE_NOT_ALLOWED', `站点无法解析：${raw}`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return fail('SITE_NOT_ALLOWED', `只允许 http(s)：${parsed.protocol}`);
  }
  const hostErr = checkHost(parsed.hostname);
  if (hostErr !== null) return fail('HTTP_BLOCKED', hostErr);

  const pathFromSite = parsed.pathname === '/' ? '' : parsed.pathname;
  const pathRaw = pathInput.trim() !== '' ? pathInput : pathFromSite;
  if (pathRaw.includes('..') || pathRaw.includes('\\')) {
    return fail('PATH_NOT_ALLOWED', `路径含越界片段：${pathRaw}`);
  }
  return { ok: true, url: `${parsed.origin}${normalizePath(pathRaw)}` };
}

function isRedirect(status: number): boolean {
  return status === 301 || status === 302 || status === 303 || status === 307 || status === 308;
}

type BodyRead = { ok: true; text: string; bytes: number };

/** 流式读取并限制体积（超限立即 cancel） */
async function readBodyCapped(response: Response): Promise<BodyRead | WorkerFetchErr> {
  const body = response.body;
  if (body === null) return { ok: true, text: '', bytes: 0 };
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const value: Uint8Array | undefined = chunk.value;
    if (value !== undefined) {
      received += value.byteLength;
      if (received > LIMITS.maxBytes) {
        await reader.cancel();
        return fail('HTTP_TOO_LARGE', `响应体超过 ${Math.round(LIMITS.maxBytes / 1024 / 1024)}MB 上限`);
      }
      chunks.push(value);
    }
  }
  const merged = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder('utf-8').decode(merged), bytes: received };
}

/** 取页主入口：跟随重定向（每跳重校验主机与协议）并限制体积 */
export async function fetchTargetPage(siteInput: string, pathInput: string): Promise<WorkerFetchResult> {
  const target = resolveTarget(siteInput, pathInput);
  if (!target.ok) return target;

  let current = target.url;
  for (let hop = 0; hop <= LIMITS.maxRedirects; hop += 1) {
    let parsed: URL;
    try {
      parsed = new URL(current);
    } catch {
      return fail('PATH_NOT_ALLOWED', `URL 非法：${current}`);
    }
    const hostErr = checkHost(parsed.hostname);
    if (hostErr !== null) return fail('HTTP_BLOCKED', hostErr);

    let response: Response;
    try {
      response = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { 'user-agent': UA, accept: 'text/html,application/xhtml+xml' },
        signal: AbortSignal.timeout(LIMITS.timeoutMs),
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return fail('HTTP_TIMEOUT', `读取失败：${message}`);
    }

    if (isRedirect(response.status)) {
      const location = response.headers.get('location');
      if (location === null || location === '') {
        return fail('HTTP_STATUS', `重定向缺少 Location（HTTP ${response.status}）`);
      }
      if (hop === LIMITS.maxRedirects) {
        return fail('HTTP_TOO_MANY_REDIRECTS', `重定向超过 ${LIMITS.maxRedirects} 跳`);
      }
      const next = new URL(location, current).toString();
      const nextProtocol = new URL(next).protocol;
      if (nextProtocol !== 'http:' && nextProtocol !== 'https:') {
        return fail('HTTP_BLOCKED', `重定向协议不合法：${next}`);
      }
      current = next;
      continue;
    }

    if (!response.ok) return fail('HTTP_STATUS', `HTTP ${response.status}（${current}）`);

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType !== '' && !contentType.includes('html') && !contentType.includes('text/plain')) {
      return fail('HTTP_STATUS', `返回的不是 HTML：${contentType}`);
    }

    const read = await readBodyCapped(response);
    if (!read.ok) return read;
    if (read.text.trim() === '') return fail('HTML_EMPTY', `页面内容为空：${current}`);
    return { ok: true, html: read.text, finalUrl: current, bytes: read.bytes };
  }
  return fail('HTTP_TOO_MANY_REDIRECTS', `重定向超过 ${LIMITS.maxRedirects} 跳`);
}

