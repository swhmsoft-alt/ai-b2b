/**
 * lib/doc-model.ts — DOM 抽取（V2）
 * 纯函数（cheerio + 字符串处理），无 env / 网络 / 文件 / 时间依赖。
 * 负责：正文口径、链接分类、图片分类与角色、FAQ 可见项、体积构成（字节）。
 */
import { load, type CheerioAPI } from 'cheerio';
import { CSR_RISK_RULE, LINK_RULE } from '../config/seo-rules.ts';
import { byteLength, type SizeBreakdown } from './size-profile.ts';

export type LinkCategory =
  | 'nav' | 'footer' | 'breadcrumb' | 'body' | 'product' | 'service' | 'conversion' | 'cross-subdomain' | 'other';

export interface LinkInfo {
  href: string;
  /** 锚文本（= 可访问名称：text / aria-label / title / img alt / svg title 的优先级结果） */
  text: string;
  /** 可访问名称来自哪里 */
  nameSource: 'text' | 'aria-label' | 'title' | 'img-alt' | 'svg-title' | 'none';
  /** 所属内容区块 key（同一区块内重复 href 才可能是低质量重复） */
  blockKey: string;
  category: LinkCategory;
  /** 是否同主机站内链接（含跨子域以外的站内路径） */
  internal: boolean;
  invalid: boolean;
  invalidReason?: string;
  genericAnchor: boolean;
}

/** 正文内容单元（用于"证据必须来自真实原文 + 标注来源位置"） */
export interface ContentUnit {
  kind: 'paragraph' | 'list-item' | 'table-cell' | 'heading';
  index: number;
  text: string;
}

export interface FaqItem {
  question: string;
  answer: string;
  source: 'details' | 'heading';
}

export type ImageRole = 'content' | 'decorative' | 'logo' | 'functional' | 'unknown';

export interface ImageInfo {
  src: string;
  alt: string;
  hasAltAttr: boolean;
  role: ImageRole;
  /** alt 是否合规（按角色判定；unknown 角色由人工确认） */
  altCompliant: boolean;
  hasDim: boolean;
  hasAspectRatio: boolean;
  loading: string;
  area: number;
  needsReview: boolean;
}

export interface JsonLdBlock {
  raw: string;
  valid: boolean;
  parsed?: unknown;
}

export interface DocModel {
  $: CheerioAPI;
  htmlBytes: number;
  title: string;
  lang: string;
  canonical?: string;
  noindex: boolean;
  hreflang: string[];
  jsonLd: JsonLdBlock[];
  headings: { level: number; text: string }[];
  links: LinkInfo[];
  images: ImageInfo[];
  hasForm: boolean;
  formSignals: string[];
  hasTable: boolean;
  hasSelect: boolean;
  /** 可见 FAQ 条目数（<details> 或 FAQ 容器内的问答项） */
  faqVisibleCount: number;
  faqQuestions: string[];
  /** 可见 FAQ 的问题 + 答案（逐条核对用） */
  faqItems: FaqItem[];
  /** 正文内容单元（段落/列表项/表格单元/小标题），用于意图证据来源定位 */
  contentUnits: ContentUnit[];
  hasAuthor: boolean;
  hasUpdated: boolean;
  hasToc: boolean;
  text: string;
  paragraphs: string[];
  sentences: string[];
  scriptBytes: number;
  hasEmptyRoot: boolean;
  sizes: SizeBreakdown;
}

const STRIP_SELECTORS = [
  'script', 'style', 'noscript', 'template', 'svg', 'nav', 'footer', 'body > header', 'aside',
  '[hidden]', '[aria-hidden="true"]',
];
const HIDDEN_STYLE_RE = /display\s*:\s*none|visibility\s*:\s*hidden/i;

export function cleanText(input: string): string {
  return input.replace(/\s+/g, ' ').trim();
}

/** 正文抽取：剔除脚本/样式/导航/页脚/隐藏元素后，优先 main → article → body */
export function extractMainText($: CheerioAPI): { text: string; paragraphs: string[]; sentences: string[] } {
  const work = load($.html() ?? '');
  for (const selector of STRIP_SELECTORS) work(selector).remove();
  work('*').each((_, el) => {
    const style = work(el).attr('style');
    if (style !== undefined && HIDDEN_STYLE_RE.test(style)) work(el).remove();
  });
  const main = work('main').first();
  const article = work('article').first();
  const body = work('body').first();
  const container = main.length > 0 ? main : article.length > 0 ? article : body;
  // 段落口径：只取 p / li / td / blockquote（标题单独统计，不计入"首段"）
  const paragraphs: string[] = [];
  container.find('p, li, td, blockquote').each((_, el) => {
    const t = cleanText(work(el).text());
    if (t !== '') paragraphs.push(t);
  });
  const text = cleanText(container.text());
  // 句子切分按段落进行（避免段落拼接后缺少空白导致切不开）
  const sentences = paragraphs
    .flatMap((p) => p.split(/(?<=[.!?。！？；;])\s+/))
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return { text, paragraphs: paragraphs.length > 0 ? paragraphs : text === '' ? [] : [text], sentences };
}

export function parseJsonLdBlocks($: CheerioAPI): JsonLdBlock[] {
  const out: JsonLdBlock[] = [];
  $('script[type="application/ld+json"]').each((_, el) => {
    const raw = $(el).text();
    try {
      out.push({ raw, valid: true, parsed: JSON.parse(raw) as unknown });
    } catch {
      out.push({ raw, valid: false });
    }
  });
  return out;
}

// ───────────────────────────── 链接分类（V2 需求三-2） ─────────────────────────────

const PRODUCT_PATH_RE = /\/(products?|parts?|standard-parts|mill-products)(\/|$)/i;
const SERVICE_PATH_RE = /\/(services?|capabilities|titanium-[a-z-]+-(services|machining-services|manufacturing)|surface-treatment|fabrication|forming|heavy-manufacturing)(\/|$)/i;
const CONVERSION_PATH_RE = /\/(rfq|contact|quote|request-a-quote|thank-you)(\/|$)/i;

function registrable(host: string): string {
  const parts = host.split('.');
  return parts.length <= 2 ? host : parts.slice(-2).join('.');
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

export function collectLinks($: CheerioAPI, pageUrl: string): LinkInfo[] {
  const pageHost = hostOf(pageUrl);
  const out: LinkInfo[] = [];
  const generic = new Set(LINK_RULE.genericAnchors.map((a) => a.toLowerCase()));
  const blockIndex = new Map<object, number>();

  $('a').each((_, el) => {
    const anchor = $(el);
    const rawHref = anchor.attr('href');
    const href = (rawHref ?? '').trim();
    const text = cleanText(anchor.text());
    const ariaLabel = cleanText(anchor.attr('aria-label') ?? '');

    // 页内锚点（#section）不参与链接质量统计
    if (href.startsWith('#') && href.length > 1) return;
    // mailto / tel 由「需求承接」模块处理
    if (/^(mailto:|tel:)/i.test(href)) return;

    const invalidReason = ((): string | undefined => {
      if (rawHref === undefined || href === '') return 'href 缺失/为空';
      if (href === '#') return '空锚点 #';
      const lower = href.toLowerCase();
      for (const prefix of LINK_RULE.invalidHrefPrefixes) {
        if (lower.startsWith(prefix)) return `无效协议 ${prefix}`;
      }
      return undefined;
    })();

    let internal = false;
    let crossSubdomain = false;
    let hrefPath = href;
    if (/^https?:\/\//i.test(href)) {
      try {
        const u = new URL(href);
        const h = u.hostname.toLowerCase();
        if (h === pageHost) {
          internal = true;
          hrefPath = u.pathname;
        } else if (pageHost !== '' && registrable(h) === registrable(pageHost)) {
          crossSubdomain = true;
          hrefPath = u.pathname;
        }
      } catch {
        /* 非法 URL：交给 invalid 判定 */
      }
    } else if (href.startsWith('/')) {
      internal = true;
      hrefPath = href.split('#')[0]!.split('?')[0]!;
    }

    const inFooter = anchor.closest('footer').length > 0;
    const inNav = anchor.closest('nav').length > 0 || anchor.closest('body > header').length > 0;
    const inBreadcrumb = anchor.closest('[class*="breadcrumb" i], [id*="breadcrumb" i], [aria-label*="breadcrumb" i]').length > 0;
    const inMain = anchor.closest('main, article').length > 0;

    let category: LinkCategory;
    if (inBreadcrumb) category = 'breadcrumb';
    else if (inFooter) category = 'footer';
    else if (inNav) category = 'nav';
    else if (crossSubdomain) category = 'cross-subdomain';
    else if (internal && PRODUCT_PATH_RE.test(hrefPath)) category = 'product';
    else if (internal && SERVICE_PATH_RE.test(hrefPath)) category = 'service';
    else if (internal && CONVERSION_PATH_RE.test(hrefPath)) category = 'conversion';
    else if (inMain) category = 'body';
    else category = 'other';
    if (crossSubdomain && category !== 'nav' && category !== 'footer' && category !== 'breadcrumb') {
      category = 'cross-subdomain';
    }

    // 可访问名称：text → aria-label → title → img alt → svg title（不能只看纯文本）
    const titleAttr = cleanText(anchor.attr('title') ?? '');
    const imgAlt = cleanText(anchor.find('img[alt]').first().attr('alt') ?? '');
    const svgTitle = cleanText(anchor.find('svg title').first().text());
    let anchorText = text;
    let nameSource: LinkInfo['nameSource'] = 'text';
    if (anchorText === '') {
      if (ariaLabel !== '') {
        anchorText = ariaLabel;
        nameSource = 'aria-label';
      } else if (titleAttr !== '') {
        anchorText = titleAttr;
        nameSource = 'title';
      } else if (imgAlt !== '') {
        anchorText = imgAlt;
        nameSource = 'img-alt';
      } else if (svgTitle !== '') {
        anchorText = svgTitle;
        nameSource = 'svg-title';
      } else {
        nameSource = 'none';
      }
    }
    const genericAnchor =
      anchorText === '' || generic.has(anchorText.toLowerCase()) || /^https?:\/\//i.test(anchorText);

    // 所属内容区块（同一区块内重复 href 才算"同区块重复"）
    const blockEl = anchor.closest('section, article, aside, form, ul, ol, table, [class*="card" i]');
    let blockKey = 'main';
    if (blockEl.length > 0) {
      const node = blockEl.get(0) as { tagName?: string } | undefined;
      let idx = node === undefined ? undefined : blockIndex.get(node);
      if (node !== undefined && idx === undefined) {
        idx = blockIndex.size + 1;
        blockIndex.set(node, idx);
      }
      const tag = (node?.tagName ?? 'block').toLowerCase();
      const cls = (blockEl.attr('class') ?? '').split(/\s+/)[0] ?? '';
      blockKey = `${tag}${cls === '' ? '' : `.${cls}`}#${idx ?? 0}`;
    }

    out.push({
      href,
      text: anchorText,
      nameSource,
      blockKey,
      category,
      internal,
      invalid: invalidReason !== undefined,
      ...(invalidReason === undefined ? {} : { invalidReason }),
      genericAnchor,
    });
  });
  return out;
}

// ───────────────────────────── 图片分类（V2 需求三-5） ─────────────────────────────

export function collectImages($: CheerioAPI): ImageInfo[] {
  const out: ImageInfo[] = [];
  $('img').each((_, el) => {
    const img = $(el);
    const src = (img.attr('src') ?? '').trim();
    const altAttr = img.attr('alt');
    const hasAltAttr = altAttr !== undefined;
    const alt = (altAttr ?? '').trim();
    const cls = `${img.attr('class') ?? ''} ${img.attr('id') ?? ''}`;
    const width = Number(img.attr('width') ?? '0');
    const height = Number(img.attr('height') ?? '0');
    const hasDim = Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
    const style = img.attr('style') ?? '';
    const parentStyle = `${img.parent().attr('style') ?? ''} ${img.parent().attr('class') ?? ''}`;
    const hasAspectRatio =
      /aspect-ratio/i.test(style) ||
      /aspect-\[|aspect-ratio|ratio-/i.test(cls) ||
      /aspect-\[|aspect-ratio/i.test(parentStyle);
    const ariaHidden =
      img.attr('aria-hidden') === 'true' || img.attr('role') === 'presentation' || img.attr('role') === 'none';
    const control = img.closest('a, button, label');
    const inControl = control.length > 0;
    const controlName = cleanText(control.text()) + cleanText(control.attr('aria-label') ?? '');
    const looksLogo = /logo/i.test(`${src} ${cls} ${alt}`);
    const looksIcon =
      /icon|sprite|arrow|chevron|caret|spinner|close/i.test(`${src} ${cls}`) ||
      (hasDim && width <= 64 && height <= 64);
    const area = hasDim ? width * height : 0;

    let role: ImageRole;
    if (looksLogo) role = 'logo';
    else if (ariaHidden) role = 'decorative';
    else if (hasAltAttr && alt === '') role = 'decorative';
    else if (inControl && (looksIcon || !hasAltAttr)) role = 'functional';
    else if (looksIcon && !hasAltAttr) role = 'unknown';
    else if (hasAltAttr && alt !== '') role = 'content';
    else if (!hasAltAttr) role = 'unknown';
    else role = 'content';

    let altCompliant: boolean;
    switch (role) {
      case 'decorative':
        altCompliant = true; // 允许 alt=""（装饰图）
        break;
      case 'logo':
        altCompliant = alt !== '' || ariaHidden;
        break;
      case 'functional':
        altCompliant = alt !== '' || ariaHidden || controlName !== '';
        break;
      case 'content':
        altCompliant = alt !== '';
        break;
      default:
        altCompliant = false; // unknown：交人工确认，不计为失败
    }

    out.push({
      src,
      alt,
      hasAltAttr,
      role,
      altCompliant,
      hasDim,
      hasAspectRatio,
      loading: (img.attr('loading') ?? '').toLowerCase(),
      area,
      needsReview: role === 'unknown',
    });
  });
  return out;
}

// ───────────────────────────── 体积构成（字节实测） ─────────────────────────────

export function measureSizes($: CheerioAPI, html: string, text: string): SizeBreakdown {
  const total = byteLength(html);
  let inlineCss = 0;
  $('style').each((_, el) => {
    inlineCss += byteLength($(el).text());
  });
  let inlineJs = 0;
  let jsonLd = 0;
  $('script').each((_, el) => {
    const s = $(el);
    if (s.attr('src') !== undefined) return; // 外部脚本不计入 HTML 体积
    const bytes = byteLength(s.text());
    if ((s.attr('type') ?? '').toLowerCase().includes('ld+json')) jsonLd += bytes;
    else inlineJs += bytes;
  });
  let svgBytes = 0;
  const svgSeen = new Map<string, number>();
  let svgCount = 0;
  let svgDuplicateBytes = 0;
  $('svg').each((_, el) => {
    const s = $(el);
    if (s.parents('svg').length > 0) return; // 只算最外层 svg，避免嵌套重复计数
    const html = $.html(s);
    const bytes = byteLength(html);
    svgBytes += bytes;
    svgCount += 1;
    const key = html.replace(/\s+/g, ' ').trim();
    const seen = svgSeen.get(key) ?? 0;
    if (seen > 0) svgDuplicateBytes += bytes; // 第 2 次及以后算重复占用
    svgSeen.set(key, seen + 1);
  });
  let base64 = 0;
  const re = /data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/=]+/gi;
  let match = re.exec(html);
  while (match !== null) {
    base64 += match[0].length;
    match = re.exec(html);
  }
  const mainEl = $('main').first().length > 0 ? $('main').first() : $('article').first();
  const mainBytes = mainEl.length > 0 ? byteLength($.html(mainEl)) : 0;

  // 内联 CSS 的「重复声明块」：同名声明体出现 ≥2 次时，第 2 次及以后记入重复字节
  const cssBlocks = new Map<string, number>();
  let cssDuplicateBytes = 0;
  $('style').each((_, el) => {
    const css = $(el).text();
    const re = /\{([^{}]*)\}/g;
    let match = re.exec(css);
    while (match !== null) {
      const body = match[1]!.replace(/\s+/g, ' ').trim();
      if (body.length >= 16) {
        const seen = cssBlocks.get(body) ?? 0;
        if (seen > 0) cssDuplicateBytes += byteLength(body);
        cssBlocks.set(body, seen + 1);
      }
      match = re.exec(css);
    }
  });

  return {
    totalBytes: total,
    inlineCssBytes: inlineCss,
    inlineJsBytes: inlineJs,
    inlineSvgBytes: svgBytes,
    inlineJsonLdBulleBytes: jsonLd,
    base64Bytes: base64,
    mainContentBytes: mainBytes,
    templateBytes: Math.max(0, total - mainBytes),
    textBytes: byteLength(text),
    cssDuplicateBytes,
    svgCount,
    svgDuplicateBytes,
  };
}

// ───────────────────────────── 内容单元 / FAQ 条目（证据来源定位） ─────────────────────────────

function cleanContainer($: CheerioAPI): CheerioAPI {
  const work = load($.html() ?? '');
  for (const selector of STRIP_SELECTORS) work(selector).remove();
  work('*').each((_, el) => {
    const style = work(el).attr('style');
    if (style !== undefined && HIDDEN_STYLE_RE.test(style)) work(el).remove();
  });
  return work;
}

/** 正文内容单元：小标题 / 段落 / 列表项 / 表格单元（每项带稳定序号，供"来源位置"引用） */
export function extractContentUnits($: CheerioAPI): ContentUnit[] {
  const work = cleanContainer($);
  const main = work('main').first();
  const article = work('article').first();
  const body = work('body').first();
  const root = main.length > 0 ? main : article.length > 0 ? article : body;
  const units: ContentUnit[] = [];
  const counter = { paragraph: 0, 'list-item': 0, 'table-cell': 0, heading: 0 };
  const push = (kind: ContentUnit['kind'], text: string): void => {
    const t = cleanText(text);
    if (t === '') return;
    counter[kind] += 1;
    units.push({ kind, index: counter[kind], text: t });
  };
  root.find('h2, h3, h4').each((_, el) => push('heading', work(el).text()));
  root.find('p').each((_, el) => push('paragraph', work(el).text()));
  root.find('li').each((_, el) => push('list-item', work(el).text()));
  root.find('td, th').each((_, el) => push('table-cell', work(el).text()));
  return units;
}

/** 可见 FAQ：问题 + 答案（<details><summary> 优先，其次 FAQ 容器内 h3/h4 + 后续节点） */
export function extractFaqItems($: CheerioAPI): FaqItem[] {
  const items: FaqItem[] = [];
  $('details').each((_, el) => {
    const details = $(el);
    const question = cleanText(details.find('summary').first().text());
    if (question === '') return;
    const clone = details.clone();
    clone.find('summary').remove();
    items.push({ question, answer: cleanText(clone.text()), source: 'details' });
  });
  if (items.length === 0) {
    $('[class*="faq" i] h3, [class*="faq" i] h4, [id*="faq" i] h3').each((_, el) => {
      const heading = $(el);
      const question = cleanText(heading.text());
      if (question === '') return;
      let answer = '';
      let next = heading.next();
      while (next.length > 0 && !/^h[1-6]$/i.test((next.get(0) as { tagName?: string } | undefined)?.tagName ?? '')) {
        answer += ` ${cleanText(next.text())}`;
        next = next.next();
      }
      items.push({ question, answer: cleanText(answer), source: 'heading' });
    });
  }
  return items;
}

// ───────────────────────────── 组装 DocModel ─────────────────────────────

export function buildDoc(html: string, url: string): DocModel {
  const $ = load(html);
  const htmlBytes = byteLength(html);
  const canonicalRaw = $('link[rel="canonical"]').first().attr('href')?.trim();
  const robots = ($('meta[name="robots"]').first().attr('content') ?? '').toLowerCase();
  const hreflang: string[] = [];
  $('link[rel="alternate"][hreflang]').each((_, el) => {
    const value = $(el).attr('hreflang');
    if (value !== undefined && value.trim() !== '') hreflang.push(value.trim());
  });
  const headings: { level: number; text: string }[] = [];
  $('h1, h2, h3, h4, h5, h6').each((_, el) => {
    const level = Number(($(el).prop('tagName') ?? '').slice(1));
    if (level >= 1 && level <= 6) headings.push({ level, text: cleanText($(el).text()) });
  });
  const formSignals: string[] = [];
  $('form').each((_, el) => {
    const form = $(el);
    const blob = `${form.attr('action') ?? ''} ${form.attr('id') ?? ''} ${form.attr('class') ?? ''} ${form.text()}`.toLowerCase();
    if (/(rfq|inquiry|quote|contact|询盘|报价)/.test(blob)) formSignals.push(cleanText(blob).slice(0, 80));
  });

  // 可见 FAQ（问题 + 答案）；FAQ 容器内 h3/h4 兜底
  const faqItems = extractFaqItems($);
  const faqQuestions = faqItems.map((item) => item.question);
  const contentUnits = extractContentUnits($);

  const { text, paragraphs, sentences } = extractMainText($);
  let scriptBytes = 0;
  $('script').each((_, el) => {
    scriptBytes += byteLength($(el).text() + ($(el).attr('src') ?? ''));
  });
  const lowerText = text.toLowerCase();
  const images = collectImages($);

  return {
    $,
    htmlBytes,
    title: cleanText($('title').first().text()),
    lang: ($('html').attr('lang') ?? '').trim(),
    canonical: canonicalRaw === undefined || canonicalRaw === '' ? undefined : canonicalRaw,
    noindex: /noindex|nofollow/.test(robots),
    hreflang,
    jsonLd: parseJsonLdBlocks($),
    headings,
    links: collectLinks($, url),
    images,
    hasForm: formSignals.length > 0,
    formSignals,
    hasTable: $('table').length > 0,
    hasSelect: $('select').length > 0,
    faqVisibleCount: faqQuestions.length,
    faqQuestions,
    faqItems,
    contentUnits,
    hasAuthor: /author|written by/.test(lowerText) || $('[rel="author"], [itemprop="author"]').length > 0,
    hasUpdated:
      /last updated|updated on|dateModified|article:modified_time/.test(lowerText) ||
      $('meta[property="article:modified_time"]').length > 0,
    hasToc: /table of contents|目录/.test(lowerText) || $('a[href^="#"]').length >= 3,
    text,
    paragraphs,
    sentences,
    scriptBytes,
    hasEmptyRoot: CSR_RISK_RULE.emptyRootSelectors.some((selector) => $(selector).length > 0),
    sizes: measureSizes($, html, text),
  };
}


