/**
 * /on-page-seo-tools/ · 页面证据索引（Evidence Index）
 *
 * 一次 cheerio 解析产出「内容块级」证据索引，供 Query Fan-Out 缺口诊断逐要素回溯：
 *   Block ID / 内容类型 / 标题层级路径 / 原始文本 / HTML 定位信息（CSS 路径 + 文本偏移）。
 *
 * 与 seo-audit 的 page-digest 同口径（同样的噪音剔除与主体容器选择），但输出粒度更细：
 * 不再只把整篇正文交给模型，也不再用关键词命中代替内容判定。
 *
 * cheerio 从 seo-audit 子项目已安装的依赖解析（geo-system 自身不声明该依赖，
 * 与 _middleware.ts 引入 page-digest 时的解析路径一致），避免新增安装步骤。
 */
// @ts-ignore -- 直接指向 seo-audit 已安装的 cheerio ESM 入口
import { load } from '../../../on-page-seo-tools/seo-audit/node_modules/cheerio/dist/esm/index.js';

export type BlockType = 'title' | 'h1' | 'h2' | 'h3' | 'paragraph' | 'list' | 'table' | 'faq';

export interface EvidenceLocator {
  cssPath: string;
  tag: string;
  index: number;
  textStart: number;
  textEnd: number;
}

export interface EvidenceBlock {
  id: string;
  type: BlockType;
  headingPath: string[];
  text: string;
  truncated: boolean;
  locator: EvidenceLocator;
}

export interface EvidenceSection {
  level: number;
  text: string;
  body: string;
}

export interface EvidenceIndex {
  title: string;
  h1: string;
  headings: { level: number; text: string }[];
  tableRows: string[];
  text: string;
  sections: EvidenceSection[];
  blocks: EvidenceBlock[];
  stats: { total: number; byType: Record<BlockType, number>; truncated: boolean };
}

const clean = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** 噪音：站点导航/页眉/页脚、脚本样式、隐藏元素（与 page-digest 同口径） */
const NOISE_SELECTORS = ['header', 'nav', 'footer', 'script', 'style', 'noscript', 'template', 'svg', 'aside', '[hidden]'];

const BLOCK_SELECTOR = 'h1,h2,h3,h4,h5,h6,p,ul,ol,table,details,blockquote';
const FAQ_HEADING_RE = /(?:^|\b)(?:faq|f\.a\.q|frequently asked questions?|q&a)(?:\b|$)|常见问题|问答/i;

const MAX_BLOCKS = 400;
const MAX_BLOCK_CHARS = 900;

/** 已捕获节点集合：避免嵌套元素（td 内的 p、li 内的 p 等）重复成块 */
function hasCapturedAncestor(node: any, captured: Set<any>): boolean {
  let current = node?.parent;
  while (current !== null && current !== undefined) {
    if (captured.has(current)) return true;
    current = current.parent;
  }
  return false;
}

/** 从主体容器到该元素的 CSS 路径 */
function buildCssPath($: any, el: any, container: any, containerTag: string): string {
  const parts: string[] = [];
  let node = el;
  let guard = 0;
  while (node !== null && node !== undefined && node !== container && guard < 40) {
    const tag = String($(node).prop('tagName') ?? '').toLowerCase();
    const parent = node.parent;
    if (tag === '' || parent === null || parent === undefined) break;
    let idx = 1;
    try {
      const siblings: any[] = $(parent).children(tag).toArray();
      const found = siblings.indexOf(node);
      idx = found >= 0 ? found + 1 : 1;
    } catch {
      idx = 1;
    }
    parts.unshift(`${tag}:nth-of-type(${idx})`);
    node = parent;
    guard += 1;
  }
  return [containerTag, ...parts].join(' > ');
}

/**
 * 构建页面证据索引。纯函数：无网络 / 无 env / 无时间与随机。
 */
export function buildEvidenceIndex(html: string): EvidenceIndex {
  const $ = load(html);
  const title = clean($('title').first().text());

  for (const selector of NOISE_SELECTORS) {
    $(selector).remove();
  }

  const main = $('main').first();
  const article = $('article').first();
  const body = $('body').first();
  const container = main.length > 0 ? main : article.length > 0 ? article : body;
  const containerTag = main.length > 0 ? 'main' : article.length > 0 ? 'article' : 'body';

  const fullText = clean(container.text());

  const blocks: EvidenceBlock[] = [];
  const captured = new Set<any>();
  const headingStack: { level: number; text: string }[] = [];
  let faqLevel = 0;
  let faqActive = false;
  let cursor = 0;
  let truncatedAny = false;

  const pushBlock = (type: BlockType, rawText: string, headingPath: string[], locator: EvidenceLocator): void => {
    const text = clean(rawText);
    if (text === '') return;
    if (blocks.length >= MAX_BLOCKS) {
      truncatedAny = true;
      return;
    }
    const truncated = text.length > MAX_BLOCK_CHARS;
    if (truncated) truncatedAny = true;
    const stored = truncated ? `${text.slice(0, MAX_BLOCK_CHARS)}…` : text;

    let textStart = -1;
    let textEnd = -1;
    const probe = text.slice(0, 60);
    const at = probe === '' ? -1 : fullText.indexOf(probe, cursor);
    if (at >= 0) {
      textStart = at;
      textEnd = Math.min(fullText.length, at + text.length);
      cursor = textEnd;
    }

    const id = `blk-${String(blocks.length + 1).padStart(3, '0')}`;
    blocks.push({ id, type, headingPath, text: stored, truncated, locator: { ...locator, textStart, textEnd } });
  };

  // 标题块（<title>）作为第 1 块，便于逐要素回溯时定位页面主题
  if (title !== '') {
    pushBlock('title', title, [], { cssPath: 'head > title:nth-of-type(1)', tag: 'title', index: 0, textStart: -1, textEnd: -1 });
  }

  const candidates: any[] = container.find(BLOCK_SELECTOR).toArray();
  const typeCounter: Record<string, number> = {};

  for (const el of candidates) {
    if (hasCapturedAncestor(el, captured)) continue;
    const tag = String($(el).prop('tagName') ?? '').toLowerCase();
    const rawText = clean($(el).text());
    if (rawText === '') continue;

    const locatorIndex = typeCounter[tag] ?? 0;
    typeCounter[tag] = locatorIndex + 1;
    const locator: EvidenceLocator = {
      cssPath: buildCssPath($, el, container.get(0), containerTag),
      tag,
      index: locatorIndex,
      textStart: -1,
      textEnd: -1,
    };

    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      const level = Number(tag.slice(1));
      if (faqActive && level <= faqLevel) faqActive = false;
      while (headingStack.length > 0 && headingStack[headingStack.length - 1].level >= level) headingStack.pop();
      const path = [...headingStack.map((h) => h.text), rawText];
      pushBlock(tag as BlockType, rawText, path, locator);
      headingStack.push({ level, text: rawText });
      if (FAQ_HEADING_RE.test(rawText)) {
        faqActive = true;
        faqLevel = level;
      }
      captured.add(el);
      continue;
    }

    const headingPath = headingStack.map((h) => h.text);

    if (tag === 'h4' || tag === 'h5' || tag === 'h6' || tag === 'p' || tag === 'blockquote') {
      pushBlock(faqActive ? 'faq' : 'paragraph', rawText, headingPath, locator);
      captured.add(el);
      continue;
    }

    if (tag === 'ul' || tag === 'ol') {
      const items = $(el)
        .children('li')
        .toArray()
        .map((li: any) => clean($(li).text()))
        .filter((t: string) => t !== '');
      pushBlock(faqActive ? 'faq' : 'list', items.join(' | ') || rawText, headingPath, locator);
      captured.add(el);
      continue;
    }

    if (tag === 'table') {
      const rows = $(el)
        .find('tr')
        .toArray()
        .map((tr: any) =>
          clean(
            $(tr)
              .children('th,td')
              .toArray()
              .map((cell: any) => clean($(cell).text()))
              .join(' / '),
          ),
        )
        .filter((t: string) => t !== '');
      pushBlock('table', rows.join(' || ') || rawText, headingPath, locator);
      captured.add(el);
      continue;
    }

    if (tag === 'details') {
      const summary = clean($(el).children('summary').first().text());
      const rest = summary === '' ? rawText : clean(rawText.replace(summary, ''));
      const text = summary === '' ? rawText : `${summary} → ${rest}`;
      pushBlock('faq', text, headingPath, locator);
      captured.add(el);
      continue;
    }

    pushBlock(faqActive ? 'faq' : 'paragraph', rawText, headingPath, locator);
    captured.add(el);
  }

  return finalizeIndex(title, fullText, blocks, truncatedAny);
}

/** 由块列表推导兼容摘要（headings / tableRows / sections / stats） */
function finalizeIndex(title: string, fullText: string, blocks: EvidenceBlock[], truncatedAny: boolean): EvidenceIndex {
  const headings = blocks
    .filter((b) => b.type === 'h1' || b.type === 'h2' || b.type === 'h3')
    .map((b) => ({ level: Number(b.type.slice(1)), text: b.text }));

  const tableRows = blocks
    .filter((b) => b.type === 'table')
    .flatMap((b) => b.text.split(/\s?\|\|\s?/).map((row) => row.trim()))
    .filter((row) => row !== '');

  const sections: EvidenceSection[] = [];
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.type !== 'h1' && block.type !== 'h2' && block.type !== 'h3') continue;
    const level = Number(block.type.slice(1));
    const parts: string[] = [];
    for (let j = i + 1; j < blocks.length; j += 1) {
      const next = blocks[j];
      if (next.type === 'h1' || next.type === 'h2' || next.type === 'h3') {
        if (Number(next.type.slice(1)) <= level) break;
      }
      parts.push(next.text);
    }
    sections.push({ level, text: block.text, body: parts.join(' ') });
  }

  const byType: Record<BlockType, number> = { title: 0, h1: 0, h2: 0, h3: 0, paragraph: 0, list: 0, table: 0, faq: 0 };
  for (const block of blocks) byType[block.type] += 1;

  return {
    title,
    h1: blocks.find((b) => b.type === 'h1')?.text ?? '',
    headings,
    tableRows,
    text: fullText,
    sections,
    blocks,
    stats: { total: blocks.length, byType, truncated: truncatedAny },
  };
}

/** 证据块统计摘要（给报告页与模型概览使用，避免整篇正文入参） */
export function evidenceSummary(index: EvidenceIndex): { total: number; byType: Record<BlockType, number>; truncated: boolean } {
  return { total: index.stats.total, byType: index.stats.byType, truncated: index.stats.truncated };
}

/** 按 Block ID 索引，供诊断引用回溯 */
export function blockMap(index: EvidenceIndex): Map<string, EvidenceBlock> {
  return new Map(index.blocks.map((block) => [block.id, block]));
}
