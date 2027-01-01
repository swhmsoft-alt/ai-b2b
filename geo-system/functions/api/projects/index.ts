/**
 * /api/projects
 * GET  → 项目列表（按 updated_at 倒序；读接口公开）
 * POST → 新建项目（写接口，需 x-geo-token）
 */
import {
  ApiError,
  dbOf,
  handle,
  json,
  newProjectId,
  parseProject,
  projectInputSchema,
  readJson,
  requireProject,
  requireWrite,
  serializeProject,
  type ApiContext,
  type ProjectRow,
} from '../_lib.ts';

export async function onRequestGet(context: ApiContext): Promise<Response> {
  return handle(async () => {
    const db = dbOf(context.env);
    const { results } = await db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all<ProjectRow>();
    return json({ ok: true, projects: (results ?? []).map(serializeProject) });
  });
}

export async function onRequestPost(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const input = parseProject(projectInputSchema, await readJson(context.request), 'project');
    const id = input.id ?? newProjectId();

    const exists = await db.prepare('SELECT id FROM projects WHERE id = ?1').bind(id).first<{ id: string }>();
    if (exists) throw new ApiError(409, `项目 id 已存在：${id}`);

    await db
      .prepare(
        `INSERT INTO projects
           (id, name, website_url, brand_name, business_description, target_markets, target_customers, status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
      )
      .bind(
        id,
        input.name,
        input.websiteUrl,
        input.brandName,
        input.businessDescription,
        input.targetMarkets,
        input.targetCustomers,
        input.status,
      )
      .run();

    const row = await requireProject(db, id);
    return json({ ok: true, project: serializeProject(row) }, 201);
  });
}
