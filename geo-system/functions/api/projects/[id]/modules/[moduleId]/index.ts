/**
 * /api/projects/:id/modules/:moduleId
 * GET  → 该模块记录列表（可选 ?status= / ?type= 筛选；读接口公开）
 * POST → 新增记录（写接口；Zod 校验用 src/lib/schemas.ts 的同一份 schema）
 */
import {
  ApiError,
  dbOf,
  handle,
  json,
  moduleOf,
  newRecordId,
  readJson,
  recordTypeOf,
  requireProject,
  requireWrite,
  serializeRecord,
  statusOf,
  titleOf,
  touchProject,
  validatePayload,
  type ApiContext,
  type D1PreparedStatement,
  type ModuleRecordRow,
} from '../../../../_lib.ts';

export async function onRequestGet(context: ApiContext): Promise<Response> {
  return handle(async () => {
    const db = dbOf(context.env);
    const projectId = String(context.params?.id ?? '');
    const moduleId = moduleOf(context.params?.moduleId);
    await requireProject(db, projectId);

    const url = new URL(context.request.url);
    const where: string[] = ['project_id = ?1', 'module_id = ?2'];
    const binds: unknown[] = [projectId, moduleId];
    const status = url.searchParams.get('status');
    if (status) {
      binds.push(status);
      where.push(`status = ?${binds.length}`);
    }
    const type = url.searchParams.get('type');
    if (type) {
      binds.push(type);
      where.push(`record_type = ?${binds.length}`);
    }

    const sql = `SELECT * FROM module_records WHERE ${where.join(' AND ')} ORDER BY updated_at DESC`;
    let stmt: D1PreparedStatement = db.prepare(sql);
    if (binds.length > 0) stmt = stmt.bind(...binds);
    const { results } = await stmt.all<ModuleRecordRow>();

    return json({
      ok: true,
      projectId,
      moduleId,
      total: (results ?? []).length,
      records: (results ?? []).map(serializeRecord),
    });
  });
}

export async function onRequestPost(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const projectId = String(context.params?.id ?? '');
    const moduleId = moduleOf(context.params?.moduleId);
    await requireProject(db, projectId);

    const body = await readJson(context.request);
    const payload = validatePayload(moduleId, body);

    const requestedId = typeof payload.id === 'string' && payload.id.trim() !== '' ? payload.id.trim() : '';
    delete payload.id;
    const id = requestedId !== '' ? requestedId : newRecordId(moduleId);

    const exists = await db
      .prepare('SELECT id FROM module_records WHERE project_id = ?1 AND module_id = ?2 AND id = ?3')
      .bind(projectId, moduleId, id)
      .first<{ id: string }>();
    if (exists) throw new ApiError(409, `记录 id 已存在：${moduleId}/${id}`);

    await db
      .prepare(
        `INSERT INTO module_records (id, project_id, module_id, record_type, title, payload, status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(
        id,
        projectId,
        moduleId,
        recordTypeOf(moduleId, payload),
        titleOf(moduleId, payload),
        JSON.stringify(payload),
        statusOf(moduleId, payload),
      )
      .run();
    await touchProject(db, projectId);

    const row = await db
      .prepare('SELECT * FROM module_records WHERE project_id = ?1 AND module_id = ?2 AND id = ?3')
      .bind(projectId, moduleId, id)
      .first<ModuleRecordRow>();
    return json({ ok: true, record: row ? serializeRecord(row) : null }, 201);
  });
}
