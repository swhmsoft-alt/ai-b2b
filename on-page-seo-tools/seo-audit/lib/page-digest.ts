/**
 * lib/page-digest.ts — 轻量页面摘要（供 /on-page-seo-tools/ 的「查询扇出」诊断使用）
 *
 * 一次 cheerio 解析；**先剔除 header / nav / footer 等噪音**，再只取主体内容区
 * （main → article → body）的 h1–h3、原生 <table> 行、正文纯文本与「标题 → 段落」分段。
 * 不测量体积 / 不统计链接与图片 / 不抽内容单元，避免 Workers 二次全量解析触发 1102。
 * 纯函数：无 fs / 网络 / process.env / Date.now / Math.random。
 */
import { load } from 'cheerio';

export interface PageDigestSection {
  level: number;
  text: string;
  /** 该标题之后、下一个同级/更高级标题之前的所有段落/列表/表格单元文本 */
  body: string;
}

export interface PageDigest {
  title: string;
  /** 主体内容区内的 h1–h3 */
  headings: { level: number; text: string }[];
  /** 主体内容区内原生 <table> 的每一行文本（压缩空白） */
  tableRows: string[];
  /** 主体内容区正文纯文本 */
  text: string;
  /** 按 h1–h3 切分的分段（标题 + 其下文本），用于标题级证据判定 */
  sections: PageDigestSection[];
}

const clean = (value: string): string => value.replace(/\s+/g, ' ').trim();

/** 噪音：站点导航/页眉/页脚、脚本样式、隐藏元素 */
const NOISE_SELECTORS = ['header', 'nav', 'footer', 'script', 'style', 'noscript', 'template', 'svg', 'aside', '[hidden]'];

export function extractPageDigest(html: string): PageDigest {
  const $ = load(html);

  const title = clean($('title').first().text());

  for (const selector of NOISE_SELECTORS) {
    $(selector).remove();
  }

  const main = $('main').first();
  const article = $('article').first();
  const body = $('body').first();
  const container = main.length > 0 ? main : article.length > 0 ? article : body;

  const headings: { level: number; text: string }[] = [];
  container.find('h1, h2, h3').each((_, el) => {
    const level = Number(String($(el).prop('tagName') ?? '').slice(1));
    const text = clean($(el).text());
    if (level >= 1 && level <= 3 && text !== '') headings.push({ level, text });
  });

  const tableRows: string[] = [];
  container.find('table tr').each((_, el) => {
    const row = clean($(el).text());
    if (row !== '') tableRows.push(row);
  });

  // 标题 → 段落分段（文档顺序遍历标题与文本块）
  const sections: PageDigestSection[] = [];
  let current: { level: number; text: string; parts: string[] } | null = null;
  container.find('h1, h2, h3, p, li, td, blockquote').each((_, el) => {
    const tag = String($(el).prop('tagName') ?? '').toLowerCase();
    const text = clean($(el).text());
    if (text === '') return;
    if (tag === 'h1' || tag === 'h2' || tag === 'h3') {
      if (current !== null) sections.push({ level: current.level, text: current.text, body: current.parts.join(' ') });
      current = { level: Number(tag.slice(1)), text, parts: [] };
    } else if (current !== null) {
      current.parts.push(text);
    }
  });
  if (current !== null) sections.push({ level: current.level, text: current.text, body: current.parts.join(' ') });

  const text = clean(container.text());

  return { title, headings, tableRows, text, sections };
}
