-- GEO System V1 · 第一批改造：D1 初始结构
-- 迁移方式：wrangler d1 migrations apply DB --local（本地）/ --remote（生产，需授权）
-- 设计约束：
--   1. module_records 主键使用「业务 id」（如 dem-xxx、cnt-xxx），与现有 JSON 引号语义一致，
--      保证 demandIds / contentIds / entityIds 等跨模块引用不断裂；
--   2. payload 以 JSON 保存该模块的完整业务字段，不丢弃模块特有字段；
--   3. title / record_type / status 仅作列表与筛选用的冗余列，写入时由 API 从 payload 提取；
--   4. project_id 为隔离键，所有读写都必须带 project_id。

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  website_url TEXT NOT NULL DEFAULT '',
  brand_name TEXT NOT NULL DEFAULT '',
  business_description TEXT NOT NULL DEFAULT '',
  target_markets TEXT NOT NULL DEFAULT '',
  target_customers TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'paused', 'archived')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- module_id 白名单必须与 src/lib/schemas.ts 的 MODULE_KEYS 保持一致
CREATE TABLE IF NOT EXISTS module_records (
  id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  module_id TEXT NOT NULL
    CHECK (module_id IN (
      'scenarios', 'demands', 'intents', 'competitors', 'entities', 'evidences',
      'contents', 'indexations', 'citations', 'actions', 'measurements', 'compliance'
    )),
  record_type TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (project_id, module_id, id),
  FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE
);

-- 列表查询：按项目 + 模块
CREATE INDEX IF NOT EXISTS idx_module_records_project_module
  ON module_records (project_id, module_id);

-- 状态筛选：按项目 + 模块 + 状态
CREATE INDEX IF NOT EXISTS idx_module_records_project_module_status
  ON module_records (project_id, module_id, status);

-- 跨模块关联/断点检测：按模块 + 记录类型
CREATE INDEX IF NOT EXISTS idx_module_records_module_type
  ON module_records (module_id, record_type);

-- 项目列表按更新时间排序
CREATE INDEX IF NOT EXISTS idx_projects_updated_at
  ON projects (updated_at DESC);
