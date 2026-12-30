/**
 * lib/brand.ts — 品牌词判定（SPEC §7）
 *
 * 规则：
 *  - 按站点独立判定（同一词在不同站点可为/不可为品牌词）
 *  - 不调用 SERP、不联网；只基于站点自身信息（站点品牌词表，来自 config/sites.ts）
 *  - 未验证状态恒标注「品牌词 · 未验证」，不得声称已验证
 *  - **不放宽密度**：品牌词命中不降低、不豁免密度 / 聚焦度判定（引擎内不存在任何 brand 相关分值分支）
 *  - 缓存：进程内 Map 短时缓存（TTL 见 config/keyword-rules.ts），key 含 site 维度；不落盘
 */
import { BRAND_CACHE_TTL_MS } from '../config/keyword-rules.ts';

export interface BrandQuery {
  siteId: string;
  brandTerms: readonly string[];
  targetKeywords: readonly string[];
}

export interface BrandJudgement {
  status: 'none' | 'verified' | 'unverified';
  /** 展示标签：命中时恒为「品牌词 · 未验证」（SPEC §7 逐字） */
  label: string;
  /** 判定依据（命中的站点品牌词），不参与展示口径 */
  detail?: string;
}

interface CacheEntry {
  value: BrandJudgement;
  expiresAt: number;
}

const cache = new Map<string, CacheEntry>();

/** 供测试使用：清空缓存（T5 交叉调用验证）。 */
export function clearBrandCache(): void {
  cache.clear();
}

export function brandCacheSize(): number {
  return cache.size;
}

function normalize(input: string): string {
  return input.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** 纯判定（无缓存、无时间依赖）：引擎内调用此函数以保证可复现。 */
export function judgeBrand(query: BrandQuery): BrandJudgement {
  const keywords = query.targetKeywords.map(normalize).filter((k) => k !== '');
  const terms = query.brandTerms.map(normalize).filter((t) => t !== '');
  for (const keyword of keywords) {
    for (const term of terms) {
      if (keyword === term || keyword.includes(term)) {
        return {
          status: 'unverified',
          label: '品牌词 · 未验证',
          detail: `站点 ${query.siteId} 命中品牌词「${term}」`,
        };
      }
    }
  }
  return { status: 'none', label: '非品牌词' };
}

/** 缓存 key 必含 site 维度 —— 禁止跨站复用同一判定结果（T5）。 */
export function brandCacheKey(query: BrandQuery): string {
  return [query.siteId, [...query.brandTerms].map(normalize).sort().join('|'), [...query.targetKeywords].map(normalize).sort().join('|')].join(
    '::',
  );
}

/** 带进程内缓存的判定入口（页面 / CLI 层使用）。`now` 可注入，便于测试 TTL。 */
export function judgeBrandCached(query: BrandQuery, now: number = Date.now()): BrandJudgement {
  const key = brandCacheKey(query);
  const hit = cache.get(key);
  if (hit !== undefined && hit.expiresAt > now) return hit.value;
  const value = judgeBrand(query);
  cache.set(key, { value, expiresAt: now + BRAND_CACHE_TTL_MS });
  return value;
}
