/**
 * lib/tokenize.ts — 词法层（SPEC §6）：保留模式 → 分词 → 停用词 → 轻量词形归一
 * 纯函数，无 I/O、无 env、无时间依赖。
 */
import {
  CJK_PATTERN,
  CJK_SEGMENTER_GRANULARITY,
  EN_STOPWORDS,
  KEEP_PATTERNS,
  ZH_STOPWORDS,
} from '../config/keyword-rules.ts';

const EN_STOP_SET = new Set(EN_STOPWORDS.map((w) => w.toLowerCase()));
const ZH_STOP_SET = new Set(ZH_STOPWORDS);

export interface TokenizeResult {
  /** 归一化后的 token 序列（已去停用词；密度榜 / 词数 / 聚焦度共用同一口径） */
  tokens: string[];
}

export interface KeepMatch {
  start: number;
  end: number;
  text: string;
  id: string;
}

/** 找标准号 / 型号 / 牌号（保留模式），按模式优先级取非重叠区间。 */
export function findKeepMatches(input: string): KeepMatch[] {
  const taken: KeepMatch[] = [];
  const overlaps = (start: number, end: number): boolean => taken.some((m) => start < m.end && end > m.start);
  for (const { id, pattern } of KEEP_PATTERNS) {
    const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`;
    const re = new RegExp(pattern.source, flags);
    let match = re.exec(input);
    while (match !== null) {
      const text = match[0];
      const start = match.index;
      const end = start + text.length;
      if (text.trim() !== '' && !overlaps(start, end)) taken.push({ start, end, text, id });
      if (re.lastIndex <= start) re.lastIndex = start + 1;
      match = re.exec(input);
    }
  }
  return taken.sort((a, b) => a.start - b.start);
}

const WORD_RE = /[\p{L}\p{N}]+(?:[-'\u2019/][\p{L}\p{N}]+)*/gu;

/** 轻量英文词形归一（复数 -s/-es、-ing/-ed）——不做重型词干化。 */
export function lightStem(token: string): string {
  if (CJK_PATTERN.test(token)) return token;
  let t = token;
  if (t.length > 4 && t.endsWith('ies')) t = `${t.slice(0, -3)}y`;
  else if (t.length > 4 && t.endsWith('es') && !t.endsWith('ses')) t = t.slice(0, -2);
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss')) t = t.slice(0, -1);
  if (t.length > 5 && t.endsWith('ing')) t = t.slice(0, -3);
  else if (t.length > 4 && t.endsWith('ed')) t = t.slice(0, -2);
  return t;
}

let segmenter: Intl.Segmenter | null = null;
function getSegmenter(): Intl.Segmenter {
  if (segmenter === null) {
    segmenter = new Intl.Segmenter('zh-CN', { granularity: CJK_SEGMENTER_GRANULARITY as 'word' });
  }
  return segmenter;
}

/** 中文段走 Intl.Segmenter；异常时降级为逐字切分（不抛异常）。 */
function segmentCjk(chunk: string): string[] {
  try {
    const out: string[] = [];
    for (const seg of getSegmenter().segment(chunk)) {
      if (seg.isWordLike === true && seg.segment.trim() !== '') out.push(seg.segment.toLowerCase());
    }
    return out;
  } catch {
    return [...chunk].filter((ch) => ch.trim() !== '').map((ch) => ch.toLowerCase());
  }
}

function pushEnglish(raw: string): string[] {
  const lowered = raw.toLowerCase();
  if (EN_STOP_SET.has(lowered)) return [];
  const stemmed = lightStem(lowered);
  if (EN_STOP_SET.has(stemmed)) return [];
  return [stemmed];
}

function tokenizePlain(segment: string): string[] {
  const out: string[] = [];
  const normalized = segment.normalize('NFKC').toLowerCase();
  for (const match of normalized.matchAll(WORD_RE)) {
    const raw = match[0];
    if (raw === '') continue;
    if (!CJK_PATTERN.test(raw)) {
      out.push(...pushEnglish(raw));
      continue;
    }
    let buffer = '';
    const flush = (): void => {
      if (buffer === '') return;
      if (CJK_PATTERN.test(buffer)) out.push(...segmentCjk(buffer).filter((w) => !ZH_STOP_SET.has(w)));
      else out.push(...pushEnglish(buffer));
      buffer = '';
    };
    for (const ch of raw) {
      const isCjk = CJK_PATTERN.test(ch);
      if (buffer === '') buffer = ch;
      else if (isCjk !== CJK_PATTERN.test(buffer)) {
        flush();
        buffer = ch;
      } else buffer += ch;
    }
    flush();
  }
  return out;
}

/** 分词主入口（保留模式优先于停用词剔除）。「正文词数」= 输出 token 数。 */
export function tokenize(text: string): TokenizeResult {
  if (text.trim() === '') return { tokens: [] };
  const normalized = text.replace(/\s+/g, ' ').normalize('NFKC');
  const keeps = findKeepMatches(normalized);
  const tokens: string[] = [];
  let cursor = 0;
  for (const keep of keeps) {
    if (keep.start > cursor) tokens.push(...tokenizePlain(normalized.slice(cursor, keep.start)));
    tokens.push(keep.text.normalize('NFKC').replace(/\s+/g, ' ').toLowerCase());
    cursor = keep.end;
  }
  if (cursor < normalized.length) tokens.push(...tokenizePlain(normalized.slice(cursor)));
  return { tokens };
}

/** 目标词的 token 序列（用于高亮 / 覆盖率 / 变体判定） */
export function targetTokenSequences(targetKeywords: readonly string[]): { keyword: string; tokens: string[] }[] {
  const out: { keyword: string; tokens: string[] }[] = [];
  for (const keyword of targetKeywords) {
    const { tokens } = tokenize(keyword);
    if (tokens.length > 0) out.push({ keyword, tokens });
  }
  return out;
}

/** 连续短语出现次数（词序敏感） */
export function countOccurrences(tokens: readonly string[], needle: readonly string[]): number {
  if (needle.length === 0 || tokens.length < needle.length) return 0;
  let count = 0;
  for (let i = 0; i + needle.length <= tokens.length; i += 1) {
    let hit = true;
    for (let j = 0; j < needle.length; j += 1) {
      if (tokens[i + j] !== needle[j]) {
        hit = false;
        break;
      }
    }
    if (hit) count += 1;
  }
  return count;
}

/**
 * 位置覆盖率（0–1）：目标词的**全部 token 都出现**在该位置（不看顺序）。
 * 用于 Title / H1 / 首段 / 小标题的分布判定。
 */
export function coverage(targets: readonly { tokens: string[] }[], haystack: readonly string[]): number {
  if (targets.length === 0) return 0;
  const set = new Set(haystack);
  return targets.filter((t) => t.tokens.every((tok) => set.has(tok))).length / targets.length;
}

/** 字符 3-gram Dice 相似度（0–1，中英通用，本地启发式，不调模型） */
export function charTrigramDice(a: string, b: string): number {
  const grams = (input: string): Map<string, number> => {
    const compact = input.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
    const map = new Map<string, number>();
    if (compact.length < 3) {
      if (compact !== '') map.set(compact, 1);
      return map;
    }
    for (let i = 0; i + 3 <= compact.length; i += 1) {
      const g = compact.slice(i, i + 3);
      map.set(g, (map.get(g) ?? 0) + 1);
    }
    return map;
  };
  const ga = grams(a);
  const gb = grams(b);
  let overlap = 0;
  for (const [g, countA] of ga) overlap += Math.min(countA, gb.get(g) ?? 0);
  const total = [...ga.values()].reduce((x, y) => x + y, 0) + [...gb.values()].reduce((x, y) => x + y, 0);
  return total === 0 ? 0 : (2 * overlap) / total;
}

