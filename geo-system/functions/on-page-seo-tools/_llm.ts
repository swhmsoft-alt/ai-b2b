/**
 * /on-page-seo-tools/ · 模型客户端（OpenAI 兼容 /chat/completions）
 *
 * - 仅从服务端环境变量读取配置：AI_API_KEY（必需）/ AI_BASE_URL / AI_MODEL /
 *   AI_TIMEOUT_MS / AI_MAX_OUTPUT_TOKENS；密钥绝不下发到浏览器、不写入代码。
 * - 超时 / HTTP 失败 / 空输出 / JSON 解析失败 / Schema 校验失败分别返回独立错误码，
 *   由调用方决定「未完成」而不是伪造结论。
 * - 输出长度双重限制：请求侧 max_tokens + 响应侧字符上限。
 */

export interface AiEnv {
  AI_API_KEY?: string;
  AI_BASE_URL?: string;
  AI_MODEL?: string;
  AI_TIMEOUT_MS?: string;
  AI_MAX_OUTPUT_TOKENS?: string;
  /** 推理型模型的推理强度（OpenAI 兼容 reasoning_effort）；留空则不传该参数 */
  AI_REASONING_EFFORT?: string;
}

export interface AiConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  maxOutputTokens: number;
  reasoningEffort: string;
}

export type AiFailureCode =
  | 'AI_NOT_CONFIGURED'
  | 'AI_TIMEOUT'
  | 'AI_HTTP'
  | 'AI_EMPTY'
  | 'AI_OUTPUT_TOO_LONG'
  | 'AI_JSON'
  | 'AI_SCHEMA';

export type AiResult<T> = { ok: true; data: T; chars: number } | { ok: false; code: AiFailureCode; message: string };

/** 响应字符上限：防止模型输出超长内容撑爆 Worker 内存与页面体积 */
const MAX_RESPONSE_CHARS = 120_000;
const DEFAULT_TIMEOUT_MS = 25_000;
const DEFAULT_MAX_OUTPUT_TOKENS = 3_000;
const DEFAULT_BASE_URL = 'https://api.openai.com/v1';
const DEFAULT_MODEL = 'gpt-4o-mini';

const toInt = (value: string | undefined, fallback: number, min: number, max: number): number => {
  const parsed = Number.parseInt(String(value ?? ''), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
};

/** 解析模型配置；缺少 AI_API_KEY 时返回 null（调用方需显式标记「AI 未执行」） */
export function resolveAiConfig(env: AiEnv | undefined): AiConfig | null {
  const apiKey = String(env?.AI_API_KEY ?? '').trim();
  if (apiKey === '') return null;
  const baseUrl = String(env?.AI_BASE_URL ?? DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const model = String(env?.AI_MODEL ?? DEFAULT_MODEL).trim();
  return {
    apiKey,
    baseUrl,
    model: model === '' ? DEFAULT_MODEL : model,
    timeoutMs: toInt(env?.AI_TIMEOUT_MS, DEFAULT_TIMEOUT_MS, 3_000, 120_000),
    maxOutputTokens: toInt(env?.AI_MAX_OUTPUT_TOKENS, DEFAULT_MAX_OUTPUT_TOKENS, 256, 16_000),
    reasoningEffort: ['low', 'medium', 'high'].includes(String(env?.AI_REASONING_EFFORT ?? '').trim().toLowerCase())
      ? String(env?.AI_REASONING_EFFORT).trim().toLowerCase()
      : '',
  };
}

/** 仅报告 provider 主机与模型名，用于报告页标注；不含任何密钥片段 */
export function describeAiConfig(cfg: AiConfig | null): { configured: boolean; model: string; baseUrlHost: string } {
  if (cfg === null) return { configured: false, model: '', baseUrlHost: '' };
  let host = '';
  try {
    host = new URL(cfg.baseUrl).host;
  } catch {
    host = 'invalid';
  }
  return { configured: true, model: cfg.model, baseUrlHost: host };
}

/** 从模型文本输出中提取 JSON 对象（容忍 ```json 围栏、前后解释文字与多个并列对象） */
export function extractJsonObject(text: string): unknown | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const tryParse = (input: string): unknown | null => {
    try {
      return JSON.parse(input);
    } catch {
      return null;
    }
  };
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates: string[] = [];
  if (fence !== null) candidates.push(fence[1].trim());
  candidates.push(trimmed);
  for (const balanced of braceBalancedObjects(trimmed)) candidates.push(balanced);

  for (const candidate of candidates) {
    if (candidate === '') continue;
    const parsed = tryParse(candidate);
    if (parsed !== null) return parsed;
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start >= 0 && end > start) {
      const sliced = tryParse(candidate.slice(start, end + 1));
      if (sliced !== null) return sliced;
    }
  }
  return null;
}

/** 按大括号配对（跳过字符串内的大括号）扫描出所有完整 JSON 对象片段 */
function braceBalancedObjects(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] !== '{') continue;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let j = i; j < text.length; j += 1) {
      const ch = text[j];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        continue;
      }
      if (ch === '"') {
        inString = !inString;
        continue;
      }
      if (inString) continue;
      if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          out.push(text.slice(i, j + 1));
          i = j;
          break;
        }
      }
    }
  }
  return out;
}

export interface ChatRequest {
  system: string;
  user: string;
  /** 结构化校验器：返回 null 表示通过，否则返回错误描述 */
  validate: (value: unknown) => string | null;
  maxTokens?: number;
  temperature?: number;
  /** 外部中止信号（总预算耗尽时统一熔断） */
  signal?: AbortSignal;
  /** 解析/校验失败时的修正指令：触发一次自动重试（不额外计费上限内） */
  repairPrompt?: string;
}

/** 调用模型并要求返回通过 Schema 校验的 JSON 对象 */
export async function callAiJson<T = unknown>(cfg: AiConfig, request: ChatRequest): Promise<AiResult<T>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);
  const onExternalAbort = (): void => controller.abort();
  if (request.signal !== undefined) {
    if (request.signal.aborted) controller.abort();
    else request.signal.addEventListener('abort', onExternalAbort);
  }

  let response: Response | null = null;
  try {
    // 网关过载 / 限流（429、5xx、529）时重试 1 次；仍失败则由调用方标记未完成
    for (let attempt = 0; attempt < 2; attempt += 1) {
      response = await fetch(`${cfg.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${cfg.apiKey}`,
        },
        body: JSON.stringify({
          model: cfg.model,
          temperature: request.temperature ?? 0.2,
          max_tokens: Math.min(cfg.maxOutputTokens, request.maxTokens ?? cfg.maxOutputTokens),
          ...(cfg.reasoningEffort === '' ? {} : { reasoning_effort: cfg.reasoningEffort }),
          messages: [
            { role: 'system', content: request.system },
            { role: 'user', content: request.user },
          ],
        }),
        signal: controller.signal,
      });
      const retriable = response.status === 429 || response.status >= 500;
      if (!retriable || attempt === 1) break;
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const aborted = controller.signal.aborted;
    return {
      ok: false,
      code: aborted ? 'AI_TIMEOUT' : 'AI_HTTP',
      message: aborted ? `模型调用超时（>${cfg.timeoutMs}ms）` : `模型调用失败：${message}`,
    };
  } finally {
    clearTimeout(timer);
    if (request.signal !== undefined) request.signal.removeEventListener('abort', onExternalAbort);
  }

  if (response === null) {
    return { ok: false, code: 'AI_HTTP', message: '模型调用未产生响应' };
  }

  if (!response.ok) {
    let body = '';
    try {
      body = (await response.text()).slice(0, 300);
    } catch {
      body = '';
    }
    return { ok: false, code: 'AI_HTTP', message: `模型返回 HTTP ${response.status}${body === '' ? '' : `：${body}`}` };
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { ok: false, code: 'AI_JSON', message: `模型响应不是合法 JSON：${message}` };
  }

  const content = readContent(payload);
  if (content === null || content.trim() === '') {
    const finish = readFinishReason(payload);
    const hint = finish === 'length' ? '（finish_reason=length：输出被 max_tokens 截断，推理内容过长；请提高 AI_MAX_OUTPUT_TOKENS）' : '';
    return { ok: false, code: 'AI_EMPTY', message: `模型返回空内容${hint}` };
  }
  if (content.length > MAX_RESPONSE_CHARS) {
    return { ok: false, code: 'AI_OUTPUT_TOO_LONG', message: `模型输出超过 ${MAX_RESPONSE_CHARS} 字符上限` };
  }

  const parsed = extractJsonObject(content);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, code: 'AI_JSON', message: '模型输出无法解析为 JSON 对象' };
  }

  const invalid = request.validate(parsed);
  if (invalid !== null) {
    const keys = isRecord(parsed) ? Object.keys(parsed).slice(0, 12).join(',') : '(非对象)';
    return { ok: false, code: 'AI_SCHEMA', message: `模型输出未通过 Schema 校验：${invalid}（顶层字段：${keys}）` };
  }

  return { ok: true, data: parsed as T, chars: content.length };
}

/**
 * 调用模型并要求返回通过 Schema 校验的 JSON 对象；
 * 若解析/校验失败且提供了 repairPrompt，则带修正指令自动重试 1 次。
 */
export async function callAiJsonWithRepair<T>(
  cfg: AiConfig,
  request: ChatRequest,
): Promise<AiResult<T>> {
  const first = await callAiJson<T>(cfg, request);
  if (first.ok || request.repairPrompt === undefined || request.repairPrompt === '') return first;
  if (first.code !== 'AI_SCHEMA' && first.code !== 'AI_JSON' && first.code !== 'AI_EMPTY') return first;
  const repair: ChatRequest = {
    ...request,
    user: `${request.user}\n\n[修正要求] 上一次输出未通过校验（${first.message}）。请重新输出**完整**的 JSON 对象：顶层字段一个都不能少（branches 与 queries 必须同时给出），不要只输出其中一部分，也不要写任何解释文字。`,
    temperature: 0.1,
  };
  return callAiJson<T>(cfg, repair);
}

/** 读取 finish_reason（用于区分「空输出」与「被 max_tokens 截断」） */
function readFinishReason(payload: unknown): string {
  const choices = (payload as { choices?: unknown } | null)?.choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const finish = (choices[0] as { finish_reason?: unknown })?.finish_reason;
  return typeof finish === 'string' ? finish : '';
}

/** 兼容读取 chat/completions 的 content 字段（字符串或分段数组） */
function readContent(payload: unknown): string | null {
  if (payload === null || typeof payload !== 'object') return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return null;
  const first = choices[0] as { message?: { content?: unknown }; text?: unknown };
  const content = first?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = content
      .map((part) => (part !== null && typeof part === 'object' ? (part as { text?: unknown }).text : null))
      .filter((t): t is string => typeof t === 'string');
    return parts.length === 0 ? null : parts.join('');
  }
  return typeof first?.text === 'string' ? first.text : null;
}

// ───────────────────────────── Schema 校验辅助 ─────────────────────────────

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export const asString = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

export const asStringArray = (value: unknown, max = 24): string[] =>
  Array.isArray(value)
    ? value
        .map((item) => asString(item))
        .filter((item) => item !== '')
        .slice(0, max)
    : [];

export const asEnum = <T extends string>(value: unknown, allowed: readonly T[], fallback: T): T => {
  const str = asString(value);
  return (allowed as readonly string[]).includes(str) ? (str as T) : fallback;
};

export const asNumber = (value: unknown, min: number, max: number, fallback: number): number => {
  const num = typeof value === 'number' ? value : Number.parseFloat(asString(value));
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
};
