/**
 * lib/demand.ts — 需求承接判定（V2：内链只按**正文内链**计，导航/页脚不计入）
 */
import type { DocModel } from './doc-model.ts';
import {
  DEMAND_ELEMENTS,
  HEADING_DEPTH_RULE,
  type DemandElementRule,
  type DemandSignalKind,
  type Profile,
} from '../config/seo-rules.ts';

export interface DemandElementResult {
  id: string;
  hit: boolean;
  evidence: string;
}

export interface LinkStats {
  total: number;
  nav: number;
  footer: number;
  breadcrumb: number;
  body: number;
  product: number;
  service: number;
  conversion: number;
  crossSubdomain: number;
  other: number;
  /** 正文内链去重数（product + service + conversion + body） */
  bodyUnique: number;
  duplicates: number;
  /** 同一内容区块内重复的 href 次数（真正可能低质量） */
  sameBlockDuplicates: number;
  /** 跨区块重复（正文 + 相关推荐 + CTA 多次出现，通常合理） */
  crossBlockDuplicates: number;
  /** 同一 href 使用了多个不同锚文本 */
  differentAnchorSameHref: number;
  /** 导航/页脚/面包屑里的重复（模板重复，不计入正文） */
  templateRepeats: number;
  invalid: number;
  genericAnchors: number;
  navShare: number;
}

export interface DemandResult {
  elements: DemandElementResult[];
  redFlag: boolean;
  redFlagEvidence: string;
  linkStats: LinkStats;
}

export function computeLinkStats(doc: DocModel): LinkStats {
  const links = doc.links;
  const count = (category: string): number => links.filter((l) => l.category === category).length;
  const bodyish = links.filter(
    (l) => l.category === 'product' || l.category === 'service' || l.category === 'conversion' || l.category === 'body',
  );
  const template = links.filter((l) => l.category === 'nav' || l.category === 'footer' || l.category === 'breadcrumb');

  // 正文内链重复：区分「同一区块内重复」与「跨区块重复」，并识别不同锚文本
  const byHref = new Map<string, { blocks: Map<string, number>; anchors: Set<string> }>();
  for (const link of bodyish) {
    const key = link.href.replace(/\/+$/, '');
    const entry = byHref.get(key) ?? { blocks: new Map<string, number>(), anchors: new Set<string>() };
    entry.blocks.set(link.blockKey, (entry.blocks.get(link.blockKey) ?? 0) + 1);
    entry.anchors.add(link.text.toLowerCase());
    byHref.set(key, entry);
  }
  let sameBlockDuplicates = 0;
  let crossBlockDuplicates = 0;
  let differentAnchorSameHref = 0;
  for (const entry of byHref.values()) {
    let total = 0;
    let sameBlockExtra = 0;
    for (const n of entry.blocks.values()) {
      total += n;
      if (n > 1) sameBlockExtra += n - 1;
    }
    sameBlockDuplicates += sameBlockExtra;
    if (entry.blocks.size > 1) crossBlockDuplicates += entry.blocks.size - 1;
    if (entry.anchors.size > 1) differentAnchorSameHref += 1;
  }
  const duplicates = [...byHref.values()].reduce((sum, entry) => {
    const total = [...entry.blocks.values()].reduce((a, b) => a + b, 0);
    return sum + Math.max(0, total - 1);
  }, 0);

  const templateCounts = new Map<string, number>();
  for (const link of template) {
    const key = link.href.replace(/\/+$/, '');
    templateCounts.set(key, (templateCounts.get(key) ?? 0) + 1);
  }
  const templateRepeats = [...templateCounts.values()].reduce((sum, n) => sum + Math.max(0, n - 1), 0);

  const navPlatform = count('nav') + count('footer');
  return {
    total: links.length,
    nav: count('nav'),
    footer: count('footer'),
    breadcrumb: count('breadcrumb'),
    body: count('body'),
    product: count('product'),
    service: count('service'),
    conversion: count('conversion'),
    crossSubdomain: count('cross-subdomain'),
    other: count('other'),
    bodyUnique: byHref.size,
    duplicates,
    sameBlockDuplicates,
    crossBlockDuplicates,
    differentAnchorSameHref,
    templateRepeats,
    invalid: links.filter((l) => l.invalid).length,
    genericAnchors: links.filter((l) => !l.invalid && l.genericAnchor).length,
    navShare: links.length === 0 ? 0 : Math.round((navPlatform / links.length) * 1000) / 1000,
  };
}

function findKeyword(text: string, keywords: readonly string[]): string | undefined {
  for (const keyword of keywords) {
    const needle = keyword.toLowerCase();
    if (needle !== '' && text.includes(needle)) return keyword;
  }
  return undefined;
}

function countLinks(doc: DocModel, selector: string): number {
  try {
    return doc.$(selector).length;
  } catch {
    return 0;
  }
}

function matchKind(
  doc: DocModel,
  kind: DemandSignalKind,
  rule: DemandElementRule,
  lowerText: string,
  stats: { uniqueInternal: number; pdfLinks: number; mailto: number; tel: number; h2Count: number; wordCount: number },
): string | undefined {
  switch (kind) {
    case 'form':
      return doc.hasForm ? `表单：${doc.formSignals[0] ?? 'form'}` : undefined;
    case 'text': {
      const keyword = findKeyword(lowerText, rule.keywords);
      return keyword === undefined ? undefined : `可见文本含「${keyword}」`;
    }
    case 'mailto':
      return stats.mailto > 0 ? `mailto: 链接 ×${stats.mailto}` : undefined;
    case 'tel':
      return stats.tel > 0 ? `tel: 链接 ×${stats.tel}` : undefined;
    case 'pdf-link':
      return stats.pdfLinks > 0 ? `.pdf 链接 ×${stats.pdfLinks}` : undefined;
    case 'table':
      return doc.hasTable ? '存在 <table> 参数表' : undefined;
    case 'select':
      return doc.hasSelect ? '存在 <select> 规格选择器' : undefined;
    case 'faq-block':
      return doc.faqVisibleCount > 0 ? `可见 FAQ ×${doc.faqVisibleCount}` : undefined;
    case 'toc-anchor':
      return doc.hasToc ? '存在锚点目录 / TOC' : undefined;
    case 'internal-links': {
      const need = rule.minCount ?? 3;
      return stats.uniqueInternal >= need ? `正文站内链接 ×${stats.uniqueInternal}（≥${need}）` : undefined;
    }
    case 'author':
      return doc.hasAuthor ? '存在作者署名' : undefined;
    case 'updated':
      return doc.hasUpdated ? '存在更新时间信号' : undefined;
    default:
      return undefined;
  }
}

export function detectDemand(doc: DocModel, profile: Profile, wordCount: number): DemandResult {
  const lowerText = doc.text.toLowerCase();
  const linkStats = computeLinkStats(doc);
  const stats = {
    uniqueInternal: linkStats.bodyUnique,
    pdfLinks: countLinks(doc, 'a[href$=".pdf"]'),
    mailto: countLinks(doc, 'a[href^="mailto:"]'),
    tel: countLinks(doc, 'a[href^="tel:"]'),
    h2Count: doc.headings.filter((h) => h.level === 2).length,
    wordCount,
  };

  const elements: DemandElementResult[] = DEMAND_ELEMENTS[profile].map((rule) => {
    if (rule.id === 'demand-depth') {
      const depth = HEADING_DEPTH_RULE[profile];
      const hit = wordCount >= depth.wordMin && stats.h2Count >= depth.h2Min;
      return {
        id: rule.id,
        hit,
        evidence: hit
          ? `词数 ${wordCount} ≥ ${depth.wordMin} 且 H2 ×${stats.h2Count} ≥ ${depth.h2Min}`
          : `词数 ${wordCount}（需 ≥${depth.wordMin}）/ H2 ×${stats.h2Count}（需 ≥${depth.h2Min}）`,
      };
    }
    for (const kind of rule.kinds) {
      const evidence = matchKind(doc, kind, rule, lowerText, stats);
      if (evidence !== undefined) return { id: rule.id, hit: true, evidence };
    }
    return { id: rule.id, hit: false, evidence: '' };
  });

  const hasAnyCapture =
    doc.hasForm ||
    stats.mailto > 0 ||
    stats.tel > 0 ||
    stats.pdfLinks > 0 ||
    doc.hasTable ||
    doc.hasSelect ||
    findKeyword(lowerText, ['request a quote', 'get a quote', 'rfq', 'inquiry', 'quotation', '询盘', '报价']) !==
      undefined;

  const redFlagEvidence = hasAnyCapture
    ? `承接信号：${[
        doc.hasForm ? '表单' : '',
        stats.mailto > 0 ? 'mailto' : '',
        stats.tel > 0 ? 'tel' : '',
        stats.pdfLinks > 0 ? '.pdf' : '',
        doc.hasTable ? '表格' : '',
        doc.hasSelect ? '选择器' : '',
      ]
        .filter((s) => s !== '')
        .join(' / ') || '报价类文本'}`
    : '无表单、无 mailto/tel、无 .pdf 下载、无参数表与选择器、无报价类文本';

  return { elements, redFlag: !hasAnyCapture, redFlagEvidence, linkStats };
}

