/**
 * /api/projects/:id/modules/:moduleId/:recordId
 * GET    → 单条记录（详情页客户端渲染用；读接口公开）
 * PUT    → 编辑记录（写接口；Zod 校验后整条 payload 覆盖）
 * DELETE → 删除记录（写接口）
 */
import {
  ApiError,
  dbOf,
  handle,
  json,
  moduleOf,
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
  type ModuleRecordRow,
} from '../../../../_lib.ts';

export async function onRequestGet(context: ApiContext): Promise<Response> {
  return handle(async () => {
    const db = dbOf(context.env);
    const projectId = String(context.params?.id ?? '');
    const moduleId = moduleOf(context.params?.moduleId);
    const recordId = String(context.params?.recordId ?? '');
    await requireProject(db, projectId);

    const row = await db
      .prepare('SELECT * FROM module_records WHERE project_id = ?1 AND module_id = ?2 AND id = ?3')
      .bind(projectId, moduleId, recordId)
      .first<ModuleRecordRow>();
    if (!row) throw new ApiError(404, `记录不存在：${moduleId}/${recordId}`);
    return json({ ok: true, record: serializeRecord(row) });
  });
}

export async function onRequestPut(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const projectId = String(context.params?.id ?? '');
    const moduleId = moduleOf(context.params?.moduleId);
    const recordId = String(context.params?.recordId ?? '');
    await requireProject(db, projectId);

    const exists = await db
      .prepare('SELECT id FROM module_records WHERE project_id = ?1 AND module_id = ?2 AND id = ?3')
      .bind(projectId, moduleId, recordId)
      .first<{ id: string }>();
    if (!exists) throw new ApiError(404, `记录不存在：${moduleId}/${recordId}`);

    const payload = validatePayload(moduleId, await readJson(context.request));
    delete payload.id;

    await db
      .prepare(
        `UPDATE module_records SET
           record_type = ?4, title = ?5, payload = ?6, status = ?7,
           updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE project_id = ?1 AND module_id = ?2 AND id = ?3`,
      )
      .bind(
        projectId,
        moduleId,
        recordId,
        recordTypeOf(moduleId, payload),
        titleOf(moduleId, payload),
        JSON.stringify(payload),
        statusOf(moduleId, payload),
      )
      .run();
    await touchProject(db, projectId);

    const row = await db
      .prepare('SELECT * FROM module_records WHERE project_id = ?1 AND module_id = ?2 AND id = ?3')
      .bind(projectId, moduleId, recordId)
      .first<ModuleRecordRow>();
    return json({ ok: true, record: row ? serializeRecord(row) : null });
  });
}

export async function onRequestDelete(context: ApiContext): Promise<Response> {
  return handle(async () => {
    requireWrite(context.request, context.env);
    const db = dbOf(context.env);
    const projectId = String(context.params?.id ?? '');
    const moduleId = moduleOf(context.params?.moduleId);
    const recordId = String(context.params?.recordId ?? '');
    await requireProject(db, projectId);

    const exists = await db
      .prepare('SELECT id FROM module_records WHERE project_id = ?1 AND module_id = ?2 AND id = ?3')
      .bind(projectId, moduleId, recordId)
      .first<{ id: string }>();
    if (!exists) throw new ApiError(404, `记录不存在：${moduleId}/${recordId}`);

    await db
      .prepare('DELETE FROM module_records WHERE project_id = ?1 AND module_id = ?2 AND id = ?3')
      .bind(projectId, moduleId, recordId)
      .run();
    await touchProject(db, projectId);

    return json({ ok: true, deleted: { moduleId, recordId } });
  });
}
