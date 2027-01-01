/**
 * /api/** 共用底座：D1 访问、写接口鉴权、统一 JSON 响应与错误处理、Zod 校验包装。
 * 约束：不重复任何算法逻辑；校验 schema 来自 src/lib/schemas.ts（唯一来源）。
 */
import { z } from 'zod';
import { MODULE_SCHEMAS, isModuleKey, type ModuleKey } from '../../src/lib/schemas.ts';
import { RULES } from '../../src/lib/validate-rules.ts';

/** D1 最小类型声明（避免引入 @cloudflare/workers-types 依赖） */
export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = unknown>(): Promise<T | null>;
  all<T = unknown>(): Promise<{ results?: T[] }>;
  run(): Promise<{ success?: boolean }>;
}
export interface D1Database {
  prepare(query: string): D1PreparedStatement;
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>;
}

export interface Env {
  DB?: D1Database;
  /** Pages secret：写接口密钥，绝不下发到浏览器 */
  GEO_WRITE_TOKEN?: string;
}

export interface ApiContext {
  request: Request;
  env: Env;
  params?: Record<string, string | string[] | undefined>;
}

export interface ProjectRow {
  id: string;
  name: string;
  website_url: string;
  brand_name: string;
  business_description: string;
  target_markets: string;
  target_customers: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export interface ModuleRecordRow {
  id: string;
  project_id: string;
  module_id: string;
  record_type: string;
  title: string;
  payload: string;
  status: string;
  created_at: string;
  updated_at: string;
}

export class ApiError extends Error {
  status: number;
  details?: unknown;
  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.details = details;
  }
}

export const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });

export const fail = (status: number, error: string, details?: unknown): Response =>
  json(details === undefined ? { ok: false, error } : { ok: false, error, details }, status);

/** 常量时间比较，避免 token 逐字符提前返回 */
const timingSafeEqual = (a: string, b: string): boolean => {
  const enc = new TextEncoder();
  const av = enc.encode(a);
  const bv = enc.encode(b);
  if (av.length !== bv.length) return false;
  let diff = 0;
  for (let i = 0; i < av.length; i += 1) diff |= av[i] ^ bv[i];
  return diff === 0;
};

/** 写接口鉴权：请求头 x-geo-token 与 Pages secret GEO_WRITE_TOKEN 比对；未配置则整体禁用写操作 */
export const requireWrite = (request: Request, env: Env): void => {
  const expected = env.GEO_WRITE_TOKEN ?? '';
  if (expected === '') throw new ApiError(503, 'GEO_WRITE_TOKEN 未配置，写接口已禁用');
  const actual = request.headers.get('x-geo-token') ?? '';
  if (!timingSafeEqual(actual, expected)) throw new ApiError(401, '写操作被拒绝：缺少或错误的 x-geo-token');
};

/** D1 绑定检查 */
export const dbOf = (env: Env): D1Database => {
  if (!env.DB) throw new ApiError(503, 'D1 未绑定：请检查 wrangler.toml 的 [[d1_databases]]');
  return env.DB;
};

/** 统一异常兜底：ApiError 返回自身状态码，其余一律 500 */
export const handle = async (fn: () => Promise<Response>): Promise<Response> => {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ApiError) return fail(error.status, error.message, error.details);
    const message = error instanceof Error ? error.message : String(error);
    return fail(500, `服务端异常：${message}`);
  }
};

export const readJson = async (request: Request): Promise<Record<string, unknown>> => {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ApiError(400, '请求体不是合法 JSON');
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ApiError(400, '请求体必须是 JSON 对象');
  }
  return raw as Record<string, unknown>;
};

/** 模块白名单：非法 module 段直接 404，避免落入 500 或落到非预期分支 */
export const moduleOf = (value: string | string[] | undefined): ModuleKey => {
  const key = Array.isArray(value) ? value[0] : value;
  if (!key || !isModuleKey(key)) throw new ApiError(404, `未知模块：${String(key ?? '')}`);
  return key;
};

/** 业务 id 前缀规则与 validate-rules.ts 的 RULES.prefix 保持一致（sce-/dem-/int-…） */
export const newRecordId = (module: ModuleKey): string => {
  const prefix = RULES[module]?.prefix ?? 'rec';
  const stamp = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return `${prefix}-${stamp}${rand}`;
};

/** record_type 冗余列来源（各模块自有分类字段，缺失则为空串） */
const RECORD_TYPE_FIELDS: Record<ModuleKey, string> = {
  scenarios: 'stage',
  demands: 'type',
  intents: 'intentType',
  competitors: '',
  entities: 'type',
  evidences: '',
  contents: '',
  indexations: '',
  citations: '',
  actions: '',
  measurements: 'refType',
  compliance: 'type',
};

/** status 冗余列来源（仅部分模块有状态字段） */
const STATUS_FIELDS: Record<ModuleKey, string> = {
  scenarios: '',
  demands: '',
  intents: 'status',
  competitors: '',
  entities: '',
  evidences: '',
  contents: 'status',
  indexations: 'status',
  citations: '',
  actions: '',
  measurements: 'abTestStatus',
  compliance: 'status',
};

const strOf = (value: unknown): string => (typeof value === 'string' ? value : '');

export const recordTypeOf = (module: ModuleKey, payload: Record<string, unknown>): string => {
  const field = RECORD_TYPE_FIELDS[module];
  return field ? strOf(payload[field]) : '';
};

export const statusOf = (module: ModuleKey, payload: Record<string, unknown>): string => {
  const field = STATUS_FIELDS[module];
  return field ? strOf(payload[field]) : '';
};

/** 列表展示标题：优先 title，entities 模块以 name 兜底 */
export const titleOf = (module: ModuleKey, payload: Record<string, unknown>): string =>
  strOf(payload.title) || (module === 'entities' ? strOf(payload.name) : '');

/** 写入前 Zod 校验：使用与 content.config.ts 相同的 schema，v1 全量字段保留（catchall） */
export const validatePayload = (module: ModuleKey, input: unknown): Record<string, unknown> => {
  const parsed = MODULE_SCHEMAS[module].safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new ApiError(422, `字段校验失败（${module}）`, issues);
  }
  return parsed.data as Record<string, unknown>;
};

/** 项目存在性检查：跨项目访问一律 404（不区分"不存在"与"无权限"） */
export const requireProject = async (db: D1Database, projectId: string): Promise<ProjectRow> => {
  const row = await db.prepare('SELECT * FROM projects WHERE id = ?1').bind(projectId).first<ProjectRow>();
  if (!row) throw new ApiError(404, `项目不存在：${projectId}`);
  return row;
};

/** 记录行 → 前端 JSON（payload 展开，冗余列作为只读字段回显） */
export const serializeRecord = (row: ModuleRecordRow): Record<string, unknown> => {
  let payload: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.payload);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) payload = parsed as Record<string, unknown>;
  } catch {
    payload = {};
  }
  return {
    ...payload,
    id: row.id,
    moduleId: row.module_id,
    projectId: row.project_id,
    recordType: row.record_type,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

/** 写入后刷新项目 updated_at，保证项目列表按活跃度排序 */
export const touchProject = async (db: D1Database, projectId: string): Promise<void> => {
  await db
    .prepare("UPDATE projects SET updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?1")
    .bind(projectId)
    .run();
};

/**
 * 项目字段校验：API 侧使用 camelCase，数据库列为 snake_case，映射集中在 serializeProject。
 * 新建要求 name，其余字段缺省为空串 / active。
 */
export const projectInputSchema = z.object({
  id: z
    .string()
    .min(1)
    .max(64)
    .regex(/^[a-z0-9][a-z0-9_-]*$/i, 'id 只能包含字母、数字、连字符与下划线')
    .optional(),
  name: z.string().min(1, 'name 不能为空'),
  websiteUrl: z.string().default(''),
  brandName: z.string().default(''),
  businessDescription: z.string().default(''),
  targetMarkets: z.string().default(''),
  targetCustomers: z.string().default(''),
  status: z.enum(['active', 'paused', 'archived']).default('active'),
});

export type ProjectInput = z.infer<typeof projectInputSchema>;

/** 局部更新：字段全部可选，id 不可改 */
export const projectPatchSchema = projectInputSchema.partial().omit({ id: true });

export const serializeProject = (row: ProjectRow): Record<string, unknown> => ({
  id: row.id,
  name: row.name,
  websiteUrl: row.website_url,
  brandName: row.brand_name,
  businessDescription: row.business_description,
  targetMarkets: row.target_markets,
  targetCustomers: row.target_customers,
  status: row.status,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const newProjectId = (): string =>
  `prj-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** 统一的 Zod 校验包装（项目类输入） */
export const parseProject = <T>(schema: z.ZodType<T>, input: unknown, label: string): T => {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => ({
      path: issue.path.join('.'),
      message: issue.message,
    }));
    throw new ApiError(422, `字段校验失败（${label}）`, issues);
  }
  return parsed.data;
};
