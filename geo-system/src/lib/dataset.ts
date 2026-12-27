/**
 * 真实 / 演示数据隔离（单一入口）
 * 规则：只要任意模块存在至少 1 条 fixture !== true 的真实记录，
 * 所有指标、健康度与断点检测默认仅基于真实记录计算（自动屏蔽演示沙盘数据）；
 * 当真实记录为 0 条时，回退使用演示数据，保证沙盘仍可独立演示。
 */
import type { Row } from './loader';

/** 判真实：fixture !== true 视为企业真实数据 */
export const isReal = (row: Row): boolean => row.fixture !== true;

export interface ScopeInfo {
  mode: 'real' | 'fixture';
  real: number;
  fixture: number;
}

/** 对「多条记录列表」统一判定：任一条为真实记录 → 全部按真实口径过滤 */
export const scopeLists = (lists: Row[][]): Row[][] => {
  const useReal = lists.some((list) => (list ?? []).some(isReal));
  return lists.map((list) => (useReal ? (list ?? []).filter(isReal) : (list ?? [])));
};

/** 单表隔离（供纯函数入口使用，幂等） */
export const scopeList = (rows: Row[]): Row[] => scopeLists([rows])[0];

/** 多模块隔离：存在任意真实记录 → 全模块仅保留真实记录；否则原样返回 */
export const scopeRows = (
  rowsByModule: Record<string, Row[]>,
): { rows: Record<string, Row[]>; info: ScopeInfo } => {
  const all = Object.values(rowsByModule).flatMap((list) => list ?? []);
  const real = all.filter(isReal).length;
  const fixture = all.length - real;
  const mode: ScopeInfo['mode'] = real > 0 ? 'real' : 'fixture';
  const rows: Record<string, Row[]> = {};
  for (const [key, list] of Object.entries(rowsByModule)) {
    rows[key] = mode === 'real' ? (list ?? []).filter(isReal) : (list ?? []);
  }
  return { rows, info: { mode, real, fixture } };
};

/** 多模块隔离（仅返回数据） */
export const scopeModuleMap = (rowsByModule: Record<string, Row[]>): Record<string, Row[]> =>
  scopeRows(rowsByModule).rows;
