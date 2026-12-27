/**
 * 上下游关联索引（构建期全量计算，不修改任何数据文件）。
 * 引用在 JSON 中是单向存储的，这里同时产出：
 *   outbound：本记录引用了哪些记录（下游）
 *   inbound ：哪些记录引用了本记录（上游 / 反向索引）
 */
import type { Row } from './loader';

export interface RelationRef {
  moduleKey: string;
  id: string;
  title: string;
}

export interface RelationIndex {
  outbound: Record<string, RelationRef[]>;
  inbound: Record<string, RelationRef[]>;
}

/** 数组型引用字段 → 目标模块 */
const ARRAY_REFS: [string, string][] = [
  ['scenarioIds', 'scenarios'],
  ['demandIds', 'demands'],
  ['intentIds', 'intents'],
  ['evidenceIds', 'evidences'],
  ['entityIds', 'entities'],
  ['contentIds', 'contents'],
];

const keyOf = (moduleKey: string, id: string): string => `${moduleKey}/${id}`;

const titleOf = (row: Row): string => (typeof row.title === 'string' && row.title ? row.title : row.id);

export function buildRelations(rowsByModule: Record<string, Row[]>): RelationIndex {
  const lookup = new Map<string, Row>();
  for (const [mod, rows] of Object.entries(rowsByModule)) {
    for (const row of rows) lookup.set(keyOf(mod, row.id), row);
  }

  const outbound: Record<string, RelationRef[]> = {};
  const inbound: Record<string, RelationRef[]> = {};
  const seen = new Set<string>();

  const link = (fromKey: string, fromRef: RelationRef, toModule: string, toId: string): void => {
    if (!lookup.has(keyOf(toModule, toId))) return;
    const dedupe = `${fromKey}->${toModule}/${toId}`;
    if (seen.has(dedupe)) return;
    seen.add(dedupe);

    const target = lookup.get(keyOf(toModule, toId));
    const targetTitle = target ? titleOf(target) : toId;

    (outbound[fromKey] ??= []).push({ moduleKey: toModule, id: toId, title: targetTitle });
    (inbound[keyOf(toModule, toId)] ??= []).push(fromRef);
  };

  for (const [mod, rows] of Object.entries(rowsByModule)) {
    for (const row of rows) {
      const selfKey = keyOf(mod, row.id);
      const selfRef: RelationRef = { moduleKey: mod, id: row.id, title: titleOf(row) };

      for (const [field, targetModule] of ARRAY_REFS) {
        const list = row[field];
        if (!Array.isArray(list)) continue;
        for (const rid of list) link(selfKey, selfRef, targetModule, String(rid));
      }

      // measurements / compliance 使用 refType + refId 指向任意模块
      if (typeof row.refType === 'string' && typeof row.refId === 'string') {
        link(selfKey, selfRef, row.refType, row.refId);
      }
    }
  }

  return { outbound, inbound };
}
