/**
 * config/seo-rules.ts — V2.0 规则（模块权重 100 分制）
 *
 * 变更要点（相对 V1.0）：
 *   - 权重体系：7 模块 = 15 / 15 / 25 / 10 / 10 / 15 / 10 = 100（模块内部按项加权归一）
 *   - referenceOnly：密度 / 唯一词占比 / HTML 绝对体积 / ALT 原始数量 / JSON-LD 类型数量 / 内链总数
 *     只展示、不进分母（不再因"数字不好看"扣分）
 *   - impact：P0 严重技术问题 / P1 重要 / P2 一般 / P3 低优先级建议
 *   - 封顶只允许 P0 触发（见 P0_CAPS）；词数、聚焦度等降级为模块内警告
 *   - 全部阈值为**可配置默认值**，不是 Google 排名规则
 */

export const SCORING_VERSION = '2.0';

export type Profile = 'b2b-product' | 'guide' | 'comparison';
export const PROFILES: readonly Profile[] = ['b2b-product', 'guide', 'comparison'];
export const DEFAULT_PROFILE: Profile = 'b2b-product';
export const PROFILE_LABELS: Record<Profile, string> = {
  'b2b-product': 'B2B 产品页（默认）',
  guide: '指南 / 长文',
  comparison: '对比页',
};

/** 影响等级（P0 才允许触发总分封顶） */
export type Impact = 'P0' | 'P1' | 'P2' | 'P3' | 'none';

/** 结论来源：规则结果 / 语义推断（本地启发式，非模型） */
export type EvidenceKind = 'rule' | 'heuristic';

export interface CheckItemRule {
  id: string;
  title: string;
  /** 项权重（0 = 参考指标，不进分母） */
  weight: number;
  /** 参考指标：只展示，不参与评分 */
  referenceOnly?: boolean;
  /** 未达标时的影响等级 */
  impact: Impact;
  advice: string;
  profiles?: readonly Profile[];
  /** 判定为 N/A 的时机（人工可读说明） */
  naWhen?: string;
  evidenceKind?: EvidenceKind;
}

export interface ModuleRule {
  id: string;
  title: string;
  /** 模块权重（7 模块合计 100） */
  weight: number;
  items: readonly CheckItemRule[];
}

const R = 'rule' as const;
const H = 'heuristic' as const;

export const MODULE_RULES: readonly ModuleRule[] = [
  {
    id: 'crawl-index',
    title: 'A · 可抓取与索引',
    weight: 15,
    items: [
      { id: 'canonical', title: 'canonical 声明', weight: 6, impact: 'P0', advice: '在 <head> 输出自引用 canonical（绝对 URL，以 / 结尾）。', evidenceKind: R },
      { id: 'noindex', title: 'noindex / robots', weight: 6, impact: 'P0', advice: '移除 meta robots 的 noindex / nofollow，或确认该页本来就该被索引。', evidenceKind: R },
      { id: 'hreflang', title: 'hreflang 与语言声明', weight: 4, impact: 'P2', advice: '多语言页面补齐 hreflang 互指（含 x-default）。', evidenceKind: R, naWhen: '单语言页面可不声明 hreflang' },
      { id: 'reachable', title: '响应可取性', weight: 4, impact: 'P1', advice: '确认该路径能稳定取回 2xx HTML（本地构建产物或白名单 HTTP）。', evidenceKind: R },
      { id: 'html-size', title: 'HTML 体积（参考）', weight: 0, referenceOnly: true, impact: 'P2', advice: '看「HTML 体积构成」表按实际构成处理（内联 SVG / 内联 JS / 内联 CSS）。', evidenceKind: R },
    ],
  },
  {
    id: 'structure',
    title: 'B · Title / H1 与语义结构',
    weight: 15,
    items: [
      { id: 'title-length', title: '<title> 长度（诊断）', weight: 0, referenceOnly: true, impact: 'P3', advice: '字符数只作诊断信号：配合关键词覆盖与截断风险一起看，61 字符不等于严重问题。', evidenceKind: R },
      { id: 'title-keyword', title: '<title> 目标词覆盖', weight: 8, impact: 'P1', advice: '把核心目标词自然写进 Title（前置更佳）。', evidenceKind: R },
      { id: 'title-truncation', title: '<title> 截断风险', weight: 6, impact: 'P2', advice: 'Title 过长会在结果页被截断：把品牌后缀后移或精简修饰语。', evidenceKind: H },
      { id: 'h1-unique', title: '<h1> 唯一性', weight: 8, impact: 'P1', advice: '整页只保留 1 个 <h1>，其余层级用 <h2>/<h3>。', evidenceKind: R },
      { id: 'h1-keyword', title: '<h1> 目标词覆盖', weight: 8, impact: 'P1', advice: '让 <h1> 直接表达目标词对应的主题。', evidenceKind: R },
      { id: 'heading-hierarchy', title: '标题层级连续性', weight: 6, impact: 'P2', advice: '标题层级按 h1 → h2 → h3 递进，不跳级。', evidenceKind: R },
    ],
  },
  {
    id: 'intent-content',
    title: 'C · 搜索意图与内容质量',
    weight: 25,
    items: [
      { id: 'intent-page-type', title: '页面类型判定', weight: 6, impact: 'P2', advice: '页面类型应与内容一致（避免产品页写成博客）。', evidenceKind: H },
      { id: 'intent-match', title: '目标词意图承接', weight: 8, impact: 'P1', advice: '页面的主要内容结构要能承接目标词的搜索意图。', evidenceKind: H },
      { id: 'intent-coverage', title: '意图能力项覆盖', weight: 10, impact: 'P1', advice: '补齐目标词 + 页面类型对应的内容项（每个内容项都要有实际证据，不只是小标题）。', evidenceKind: H },
      { id: 'intent-offtopic', title: '与主题无关内容', weight: 4, impact: 'P2', advice: '把与页面主题无关的大段内容挪到独立页面或折叠。', evidenceKind: H },
      { id: 'wordcount', title: '正文词数（按档位）', weight: 8, impact: 'P1', advice: '按档位补足正文字数：材料/工艺/公差/应用场景，而不是堆关键词。', evidenceKind: R },
      { id: 'paragraph-readability', title: '段落可读性', weight: 6, impact: 'P2', advice: '拆分超长段落（单段建议 ≤ 120 词），加入小标题与列表。', evidenceKind: R },
      { id: 'sentence-duplication', title: '完全相同句子检测', weight: 8, impact: 'P1', advice: '删掉重复句子；专业术语/标准号/牌号重复不计入。', evidenceKind: R },
      { id: 'paragraph-similarity', title: '高度相似段落检测（需人工确认）', weight: 8, impact: 'P2', advice: '逐条查看双方完整原文再决定是否合并：专业内容复用不一定需要改。', evidenceKind: H },
      { id: 'boilerplate', title: '模板化文案检测', weight: 6, impact: 'P2', advice: '把反复出现的模板句收成一次，或改成与本页主题相关的具体表述。', evidenceKind: R },
      { id: 'unique-ratio', title: '唯一词占比（参考）', weight: 0, referenceOnly: true, impact: 'P3', advice: '唯一词占比只作参考：专业词汇重复属正常，不做内容质量判据。', evidenceKind: R },
    ],
  },
  {
    id: 'topic-keyword',
    title: 'D · 关键词与主题覆盖',
    weight: 10,
    items: [
      { id: 'keyword-exact', title: '精确关键词出现', weight: 8, impact: 'P1', advice: '让精确关键词至少自然出现 1 次（标题/正文均可）。', evidenceKind: R },
      { id: 'keyword-placement', title: '关键词位置覆盖（Title/H1/首段/小标题）', weight: 8, impact: 'P1', advice: '目标词至少覆盖 Title、H1、首段与小标题中的多数位置。', evidenceKind: R },
      { id: 'keyword-variants', title: '语义变体 / 同义表达', weight: 6, impact: 'P2', advice: '补充自然的语义变体（同义词、单复数、上下位词），不要机械重复精确词。', evidenceKind: H },
      { id: 'keyword-stuffing', title: '关键词机械重复检测', weight: 6, impact: 'P1', advice: '减少机械重复：同一 n-gram 密度异常高或句式重复时会被判为堆砌。', evidenceKind: R },
      { id: 'density-board', title: '全页关键词密度榜（仅参考）', weight: 0, referenceOnly: true, impact: 'P3', advice: '密度榜只做诊断，0.5%–3% 不是排名要求，不参与评分与封顶。', evidenceKind: R },
    ],
  },
  {
    id: 'media-visual',
    title: 'E · 图片与多媒体',
    weight: 10,
    items: [
      { id: 'image-alt', title: '内容图片 ALT 合规率', weight: 8, impact: 'P1', advice: '为内容图提供准确 ALT；装饰图允许 alt=""，不必强制填关键词。', evidenceKind: R },
      { id: 'image-dimension', title: '图片尺寸约束覆盖率', weight: 8, impact: 'P2', advice: '为 <img> 补 width/height，或用 CSS aspect-ratio 固定比例，减少布局偏移。', evidenceKind: R },
      { id: 'image-lazy', title: '非首屏图片懒加载', weight: 4, impact: 'P3', advice: '非首屏图片加 loading="lazy"；首屏主图不要懒加载。', evidenceKind: R, naWhen: '图片 ≤ 1 张时无意义' },
      { id: 'image-review', title: '需人工检查的图片（参考）', weight: 0, referenceOnly: true, impact: 'P3', advice: '这些图片无法仅凭 HTML 判断是内容图还是装饰图，需要人工确认。', evidenceKind: H },
    ],
  },
  {
    id: 'links-demand',
    title: 'F · 内链与需求承接',
    weight: 15,
    items: [
      { id: 'link-validity', title: '空 / 无效链接', weight: 6, impact: 'P1', advice: '修掉 href 为空、`#`、`javascript:` 的链接。', evidenceKind: R },
      { id: 'link-duplicates', title: '重复链接', weight: 4, impact: 'P2', advice: '同一 href 重复出现多次时合并（导航/页脚重复属正常，正文内重复才计）。', evidenceKind: R },
      { id: 'link-anchor', title: '锚文本语义', weight: 6, impact: 'P2', advice: '把 "click here / read more / 这里" 换成描述目标页内容的锚文本。', evidenceKind: R },
      { id: 'link-body-relevance', title: '正文内链与转化承接', weight: 8, impact: 'P1', advice: '在正文（非导航/页脚）补指向产品/服务/询盘页的链接；导航与页脚数量不计入质量。', evidenceKind: R },
      { id: 'link-cross-subdomain', title: '跨子域名链接', weight: 4, impact: 'P3', advice: '跨子域名（如 fastener./cnc.）链接需单独确认是否同一业务与是否需要 canonical 协调。', evidenceKind: R },
      { id: 'nav-bloat', title: '导航链接占比（参考）', weight: 0, referenceOnly: true, impact: 'P3', advice: '导航/页脚链接占比只作参考：它们不参与内链质量评分。', evidenceKind: R },
    ],
  },
  {
    id: 'schema-trust',
    title: 'G · Schema 与实体信任',
    weight: 10,
    items: [
      { id: 'jsonld-syntax', title: 'JSON-LD 语法合法性', weight: 8, impact: 'P0', advice: '修复 JSON 语法错误，保证 JSON.parse 能解析。', evidenceKind: R },
      { id: 'jsonld-context', title: '@context 与 @type 有效性', weight: 6, impact: 'P1', advice: '@context 用 https://schema.org；@type 用有效类型（不要用已弃用/自造类型）。', evidenceKind: R },
      { id: 'jsonld-entities', title: '实体关系完整性', weight: 10, impact: 'P1', advice: 'Organization 用稳定唯一 @id；WebPage.publisher / Service.provider 指向该 @id；BreadcrumbList 对应当前路径；消除断裂 @id 与重复 Organization。', evidenceKind: R },
      { id: 'jsonld-content-match', title: '结构化数据与页面内容一致', weight: 8, impact: 'P1', advice: 'Schema 中的 URL / name / description 要与页面实际内容一致。', evidenceKind: R },
      { id: 'faq-parity', title: 'FAQPage 与可见 FAQ 一致', weight: 6, impact: 'P2', advice: 'FAQPage 的问题与页面可见 FAQ 数量/文本要一致；没有可见 FAQ 就不要输出 FAQPage。', evidenceKind: R, naWhen: '页面既无 FAQPage 也无可见 FAQ 时 N/A' },
      { id: 'author-updated', title: '作者 / 更新时间', weight: 6, impact: 'P2', advice: '标注作者/机构署名与更新时间。', profiles: ['guide', 'comparison'], evidenceKind: R },
    ],
  },
];

// ───────────────────────── 需求承接（F 模块的注入项） ─────────────────────────

export type DemandSignalKind =
  | 'form' | 'text' | 'mailto' | 'tel' | 'pdf-link' | 'table' | 'select'
  | 'faq-block' | 'toc-anchor' | 'internal-links' | 'author' | 'updated';

export interface DemandElementRule {
  id: string;
  title: string;
  weight: number;
  impact: Impact;
  kinds: readonly DemandSignalKind[];
  keywords: readonly string[];
  minCount?: number;
  advice: string;
  /** 可选 UX 建议：展示但不计分（不因缺少它而降低 SEO 评分） */
  optional?: boolean;
}

/** 需要「可见文本命中」才算有证据（不能只靠小标题） */
export const DEMAND_ELEMENTS: Record<Profile, readonly DemandElementRule[]> = {
  'b2b-product': [
    { id: 'demand-rfq', title: 'RFQ / 询盘', weight: 6, impact: 'P1', kinds: ['form', 'text'], keywords: ['rfq', 'inquiry', 'request a quote', 'get a quote', 'contact form', '询盘', '报价单'], advice: '放置可用的询盘/报价表单（含 action 或站内表单锚点）。' },
    { id: 'demand-contact', title: '联系方式', weight: 4, impact: 'P1', kinds: ['mailto', 'tel'], keywords: [], advice: '提供 mailto: 与 tel: 可直接触达的联系方式。' },
    { id: 'demand-quote', title: '报价表述', weight: 4, impact: 'P2', kinds: ['text'], keywords: ['quote', 'quotation', 'price', 'pricing', 'cost', '报价', '价格'], advice: '明确写出报价/询价路径（无需公开单价）。' },
    { id: 'demand-drawing', title: '图纸 / PDF 交付物', weight: 4, impact: 'P2', kinds: ['pdf-link', 'text'], keywords: ['.pdf', 'drawing', 'step', 'iges', 'upload', '图纸'], advice: '说明可接收图纸格式（STEP/IGES/PDF）或提供规格书下载。' },
    { id: 'demand-spec-table', title: '参数表 / 规格表', weight: 5, impact: 'P1', kinds: ['table', 'text'], keywords: ['specification', 'tolerance', '±', '规格', '公差'], advice: '用表格呈现关键参数（材质、公差、尺寸范围、表面处理）。' },
    { id: 'demand-material-standard', title: '材质 / 标准号', weight: 4, impact: 'P1', kinds: ['text'], keywords: ['astm', 'iso', 'ams', 'uns', 'grade', 'din'], advice: '写明材质牌号与执行标准（如 ASTM B348 / Grade 5）。' },
    { id: 'demand-leadtime-compliance', title: '交期 / 合规', weight: 4, impact: 'P2', kinds: ['text'], keywords: ['lead time', 'delivery', 'ce', 'iso 9001', 'rohs', 'as9100', 'iatf', '交期', '认证'], advice: '给出交期区间与合规资质（AS9100D / IATF 16949 / ISO 9001 等）。' },
    { id: 'demand-selector', title: '规格选择器', weight: 2, impact: 'P3', kinds: ['select'], keywords: [], advice: '提供材质/尺寸选择器，降低选型门槛。' },
  ],
  guide: [
    { id: 'demand-depth', title: '内容深度', weight: 8, impact: 'P1', kinds: ['text'], keywords: [], advice: '补足正文词数与小标题数量（按 guide 档阈值）。' },
    { id: 'demand-toc', title: '目录 / TOC（可选 UX）', weight: 0, impact: 'P3', kinds: ['toc-anchor', 'text'], keywords: ['table of contents', 'contents', '目录'], advice: '可选 UX 建议：长页面加目录便于跳转，但 TOC 不是排名必要条件，缺失不扣分。', optional: true },
    { id: 'demand-internal-links', title: '内链到产品页', weight: 6, impact: 'P1', kinds: ['internal-links'], keywords: [], minCount: 3, advice: '正文内链到产品/服务/询盘页（以本页实际 href 为准）。' },
    { id: 'demand-faq', title: 'FAQ', weight: 6, impact: 'P2', kinds: ['faq-block'], keywords: [], advice: '补 FAQ 区块（可见问答 + FAQPage 同源）。' },
    { id: 'demand-author', title: '作者 / 更新时间', weight: 4, impact: 'P2', kinds: ['author', 'updated'], keywords: ['updated', 'last updated', '更新于'], advice: '标注作者署名与更新时间。' },
  ],
  comparison: [
    { id: 'demand-depth', title: '内容深度', weight: 8, impact: 'P1', kinds: ['text'], keywords: [], advice: '补足对比正文（每个对比维度都要有判别依据）。' },
    { id: 'demand-toc', title: '目录 / TOC（可选 UX）', weight: 0, impact: 'P3', kinds: ['toc-anchor', 'text'], keywords: ['table of contents', 'contents', '目录'], advice: '可选 UX 建议：对比页加目录便于跳转，缺失不扣分。', optional: true },
    { id: 'demand-internal-links', title: '内链到产品页', weight: 6, impact: 'P1', kinds: ['internal-links'], keywords: [], minCount: 3, advice: '把对比结论连接到对应产品/服务页。' },
    { id: 'demand-faq', title: 'FAQ', weight: 5, impact: 'P2', kinds: ['faq-block'], keywords: [], advice: '补 FAQ 回应「怎么选」类采购疑问。' },
    { id: 'demand-author', title: '作者 / 更新时间', weight: 3, impact: 'P2', kinds: ['author', 'updated'], keywords: ['updated', 'last updated', '更新于'], advice: '标注作者/机构更新时间。' },
  ],
};

/** 红牌项（任何档位都记录）：纯跳转 CTA 且页内无任何承接手段 */
export const CTA_RED_FLAG_RULE: CheckItemRule = {
  id: 'cta-red-flag',
  title: '红牌 · 跳转式 CTA',
  weight: 6,
  impact: 'P1',
  advice: '页内至少保留一个承接手段（表单 / 联系方式 / 规格或图纸下载）；纯跳转式 CTA 判红牌。',
  evidenceKind: 'rule',
};

// ───────────────────────────── 阈值（V2 诊断口径） ─────────────────────────────

/** Title：字符数只作诊断信号；截断风险为启发式（>70 字符按英文/中文混合字符估算） */
export const TITLE_RULE = { idealMin: 30, idealMax: 60, hardMin: 10, truncationRiskChars: 70, brandSuffixPatterns: [' | ', ' - ', ' — ', '｜'] };

/** 正文词数：按档位给「目标 / 勉强够」两档；不再封顶总分 */
export const WORDCOUNT_TARGETS: Record<Profile, { target: number; min: number }> = {
  'b2b-product': { target: 250, min: 120 },
  guide: { target: 600, min: 300 },
  comparison: { target: 400, min: 200 },
};

/** HTML 体积（参考指标，仅用于「体积构成」建议；不再直接扣分） */
export const HTML_SIZE_RULE = { goodBytes: 120 * 1024, warnBytes: 250 * 1024 };

export const PARAGRAPH_RULE = { avgMaxWords: 120, maxWords: 300, minParagraphs: 2 };

/** 内容重复检测（专业术语白名单见 keyword-rules.ts 的 DUP_ALLOWLIST） */
export const DUPLICATION_RULE = {
  exactSentenceMinTokens: 8,
  similarParagraphMinTokens: 12,
  similarParagraphMinChars: 80,
  diceThreshold: 0.85,
  boilerplateMinOccurrences: 3,
  /** containment ≥ 该值且长度比低于阈值 → 视为「一段被另一段包含」，不判重复 */
  containmentThreshold: 0.95,
};

export const ALT_RULE = { contentGoodRatio: 0.9, contentWarnRatio: 0.6 };
export const DIMENSION_RULE = { goodRatio: 0.8, warnRatio: 0.5 };
export const LAZY_RULE = { goodRatio: 0.5 };
export const HEADING_SKIP_RULE = { maxSkips: 2 };

/** 内链规则 */
export const LINK_RULE = {
  bodyMinLinks: 3,
  bodyGoodLinks: 6,
  duplicateWarnRatio: 0.35,
  /** 无语义锚文本（小写精确匹配） */
  genericAnchors: ['click here', 'here', 'read more', 'learn more', 'more', 'this', 'link', '这里', '点击这里', '了解更多', '更多', '详情'],
  invalidHrefPrefixes: ['javascript:', 'data:', 'void(0)'],
  /** 导航/页脚链接占全部站内链接的比例，超过即视为统计膨胀（仅参考） */
  navBloatRatio: 0.7,
};

/** 关键词堆砌判定（机械重复） */
export const STUFFING_RULE = { maxTargetDensityPct: 6, repeatedSentenceMinWords: 6 };

/** 密度榜参考区间（仅提示，不参与评分与封顶） */
export const DENSITY_REFERENCE_BAND = { minPct: 0.5, maxPct: 3 };

/** SSR / CSR 风险判定 */
export const CSR_RISK_RULE = {
  maxWordCount: 150,
  minScriptByteRatio: 0.3,
  emptyRootSelectors: ['#root', '#app', '#__next', '#__nuxt', '[data-reactroot]'],
};

/** 档位相关的深度门槛（guide / comparison 的 demand-depth 判分） */
export const HEADING_DEPTH_RULE: Record<Profile, { h2Min: number; wordMin: number }> = {
  'b2b-product': { h2Min: 2, wordMin: 250 },
  guide: { h2Min: 4, wordMin: 600 },
  comparison: { h2Min: 3, wordMin: 400 },
};

// ───────────────────────────── P0 封顶（唯一允许封顶的来源） ─────────────────────────────

export interface CapRule {
  itemId: string;
  /** 该项处于该状态时触发封顶 */
  at: 'failed' | 'warning';
  cap: number;
  basis: string;
}

/** 仅 P0 级严重问题可以压总分；普通建议（P1–P3）不封顶 */
export const P0_CAPS: readonly CapRule[] = [
  { itemId: 'noindex', at: 'failed', cap: 60, basis: 'P0：页面被 noindex/nofollow 标记，无法进入索引' },
  { itemId: 'canonical', at: 'warning', cap: 70, basis: 'P0：canonical 指向其它路径，存在重复收录/权重稀释风险' },
  { itemId: 'jsonld-syntax', at: 'failed', cap: 85, basis: 'P0：JSON-LD 无法解析，结构化数据完全失效' },
];

// ───────────────────────────── Schema 规则 ─────────────────────────────

export const SCHEMA_RULES = {
  validContexts: ['https://schema.org', 'http://schema.org', 'https://schema.org/', 'http://schema.org/'],
  validTypes: [
    'Organization', 'Corporation', 'LocalBusiness', 'WebSite', 'WebPage', 'CollectionPage', 'AboutPage',
    'ContactPage', 'BreadcrumbList', 'ListItem', 'ItemList', 'Service', 'Product', 'Offer', 'OfferCatalog',
    'FAQPage', 'Question', 'Answer', 'Article', 'TechArticle', 'BlogPosting', 'NewsArticle', 'Person',
    'ImageObject', 'Place', 'PostalAddress', 'ContactPoint', 'AggregateRating', 'Review', 'HowTo',
    'VideoObject', 'WebApplication', 'SoftwareApplication', 'PropertyValue', 'CreativeWork', 'Thing',
    'SearchAction', 'EntryPoint', 'Dataset', 'MerchantReturnPolicy', 'Brand', 'QuantitativeValue',
    'Certification', 'Country', 'State', 'City', 'AdministrativeArea', 'GeoCoordinates', 'Duration',
    'MonetaryAmount', 'OfferShippingDetails', 'HowToStep', 'HowToSection', 'Rating', 'Demand',
    'StructuredValue', 'SpeakableSpecification', 'InteractionCounter', 'ProfilePage', 'QAPage',
    'ImageGallery', 'AudioObject', 'MediaObject', 'SiteNavigationElement', 'WebPageElement',
    'NewsMediaOrganization', 'EducationalOrganization', 'GovernmentOrganization', 'Store', 'OnlineBusiness',
    'ProductGroup', 'TypeAndQuantityNode', 'OpeningHoursSpecification', 'OwnershipInfo', 'ReadAction',
  ],
  /** 声明了但页面没有对应可见内容 → 判为「不必要的 Schema 类型」 */
  contentBackedTypes: [
    { type: 'Product', needs: ['add to cart', 'price', '$', '€', 'buy now', 'in stock', 'moq'] },
    { type: 'Offer', needs: ['price', '$', '€', 'usd', 'moq', 'quote'] },
    { type: 'AggregateRating', needs: ['rating', 'reviews', 'stars', '评分', '评价'] },
    { type: 'Review', needs: ['review', 'rated', '评价'] },
    { type: 'HowTo', needs: ['step 1', 'steps', '步骤'] },
  ] as const,
};

// ───────────────────────────── 搜索意图（规则化，不调模型） ─────────────────────────────

export type PageType =
  | 'product' | 'product-category' | 'service' | 'guide' | 'comparison' | 'blog' | 'company' | 'unknown';

export const PAGE_TYPE_LABELS: Record<PageType, string> = {
  product: '产品 / 零件详情页',
  'product-category': '产品 / 零件分类页',
  service: '服务 / 能力页',
  guide: '指南 / 长文',
  comparison: '对比页',
  blog: '博客文章',
  company: '公司 / 信任页',
  unknown: '无法判定',
};

/** 页面类型信号（可配置默认值）：URL 模式优先，其次标题/H1 关键词 */
export const PAGE_TYPE_SIGNALS: Record<Exclude<PageType, 'unknown'>, { url: RegExp[]; headings: string[] }> = {
  product: {
    url: [/\/products?\/[^/]+\/$/i, /\/parts?\/[^/]+\/$/i, /\/standard-parts\/[^/]+\/$/i],
    headings: ['specification', 'material', 'tolerance', 'drawing'],
  },
  'product-category': {
    url: [/\/parts\/$/i, /\/products\/$/i, /\/standard-parts\/$/i, /\/mill-products\/$/i],
    headings: ['types', 'range', 'categories', 'parts'],
  },
  service: {
    url: [/\/services?\/$/i, /\/capabilities?\/$/i, /\/titanium-[a-z-]+-services\/$/i],
    headings: ['process', 'equipment', 'capabilities'],
  },
  guide: { url: [/\/resources?\//i, /\/guide\//i], headings: ['how to', 'guide', 'introduction'] },
  comparison: { url: [/\/compare\//i, /\/vs\//i, /\/comparison\//i], headings: ['vs', 'comparison', 'compare'] },
  blog: { url: [/\/blog\//i], headings: [] },
  company: {
    url: [/\/about\/?$/i, /\/quality\/?$/i, /\/certifications?\/?$/i, /\/contact\/?$/i],
    headings: ['about', 'company', 'quality'],
  },
};

export type IntentType = 'supply' | 'spec' | 'price' | 'compare' | 'howto' | 'unknown';

export const INTENT_LABELS: Record<IntentType, string> = {
  supply: '找供应商 / 定制加工（商业调研）',
  spec: '查规格 / 参数 / 材质（技术查询）',
  price: '问价格 / 询价（交易型）',
  compare: '对比选型（比较型）',
  howto: '学习 / 排错（信息型）',
  unknown: '无法判定',
};

export const INTENT_SIGNALS: Record<Exclude<IntentType, 'unknown'>, string[]> = {
  supply: ['custom', 'oem', 'odm', 'supplier', 'manufacturer', 'maker', 'factory', '定制', '加工厂', '供应商', '厂家'],
  spec: ['grade', 'specification', 'tolerance', 'properties', 'alloy', 'material', 'datasheet', 'standard', '牌号', '规格', '公差', '材质'],
  price: ['price', 'cost', 'quote', 'quotation', 'pricing', 'how much', '价格', '报价', '多少钱'],
  compare: ['vs', 'versus', 'compare', 'comparison', 'difference', 'better', '对比', '区别', '哪个好'],
  howto: ['how to', 'guide', 'tutorial', 'why', 'problem', 'troubleshoot', '如何', '为什么', '指南', '教程'],
};

/**
 * 能力项（B2B 制造类通用；按「意图 × 页面类型」动态选取，**不是所有页面的必备清单**）。
 * external: true → 仅凭 HTML 无法确认，必须人工确认（不进入覆盖率分母）。
 */
export interface CapabilityRule {
  id: string;
  label: string;
  patterns: string[];
  advice: string;
  external?: boolean;
}

export const CAPABILITY_RULES: readonly CapabilityRule[] = [
  { id: 'cap-supply', label: '供应 / 定制承接', patterns: ['custom manufactur', 'custom part', 'custom component', 'oem', 'odm', 'made to order', 'custom-built', 'made to drawing', '定制'], advice: '明确写出可承接定制/OEM（含打样与起订说明）。' },
  { id: 'cap-material', label: '材料 / 合金范围', patterns: ['grade 1', 'grade 2', 'grade 5', 'grade 7', 'grade 9', 'grade 23', 'ti-6al-4v', 'ti-6al-4v eli', 'astm b348', 'astm b265', 'ams 4928', 'ams 4911'], advice: '写明可加工的具体牌号 / 材料标准（不能只出现 "titanium"）。' },
  { id: 'cap-process', label: '制造 / 加工工艺', patterns: ['cnc machin', '5-axis', '3-axis', 'milling', 'turning', 'edm', 'waterjet', 'forging', 'welding', 'swiss machin'], advice: '写明具体工艺（如 CNC milling / turning / 5-axis / EDM）。' },
  { id: 'cap-parts', label: '零部件类型 / 应用', patterns: ['fastener', 'bolt', 'screw', 'bracket', 'flange', 'housing', 'manifold', 'impeller', 'shaft', 'tube sheet', 'thermowell', 'clamp', 'fitting', 'custom parts', 'components'], advice: '列出具体零部件类型与典型应用。' },
  { id: 'cap-drawing', label: '图纸 / 定制需求承接', patterns: ['2d drawing', '3d model', 'step file', 'step/iges', 'iges', 'cad file', 'upload drawing', 'send drawing', 'drawing and', 'dfm'], advice: '说明可接收的图纸格式与 DFM / 打样流程。' },
  { id: 'cap-quality', label: '质量控制 / 材料追溯', patterns: ['iso 9001', 'as9100', 'iatf 16949', 'rohs', 'cmm', 'inspection report', 'material certificate', 'traceability', 'mtr', 'first article'], advice: '写出质量控制与材料追溯证据（认证 / 检验方式）。' },
  { id: 'cap-contact', label: '询价 / 采购联系渠道', patterns: ['request a quote', 'get a quote', 'rfq', 'contact us', 'inquiry', 'email us', 'send us your', 'quote within'], advice: '在正文给出询价/联系入口。' },
  { id: 'cap-leadtime', label: '交期 / 起订量', patterns: ['lead time', 'delivery time', 'business days', 'production days', 'moq', 'minimum order', 'prototype in'], advice: '给出交期区间与起订量说明。' },
  { id: 'cap-factory-audit', label: '实际产能与现场核验（无法从 HTML 确认）', patterns: [], advice: '需人工确认：实际产能、设备清单与现场核验。', external: true },
];

/** 能力项证据策略（V2 校准）：证据必须来自真实原文单元，并标注来源与证据类型 */
export const CAPABILITY_EVIDENCE_POLICY = {
  /** 段落/列表/表格单元的最小字符数（低于此值只算关键词命中） */
  minUnitChars: 40,
  /** 同一段文本被另一个能力项复用前，必须在本能力项命中 ≥ N 个不同关键词 */
  reuseMinPatternHits: 2,
};

/** 「意图」→ 期望覆盖的能力项（可配置默认值；页面类型作为可选修正） */
export const INTENT_CAPABILITY_MATRIX: Record<Exclude<IntentType, 'unknown'>, { mandatory: string[]; optional: string[] }> = {
  supply: {
    mandatory: ['cap-supply', 'cap-material', 'cap-process', 'cap-parts', 'cap-drawing', 'cap-quality', 'cap-contact'],
    optional: ['cap-leadtime', 'cap-factory-audit'],
  },
  spec: {
    mandatory: ['cap-material', 'cap-quality', 'cap-process'],
    optional: ['cap-parts', 'cap-contact'],
  },
  price: {
    mandatory: ['cap-contact', 'cap-supply', 'cap-leadtime'],
    optional: ['cap-material', 'cap-process'],
  },
  compare: {
    mandatory: ['cap-material', 'cap-process', 'cap-parts'],
    optional: ['cap-quality', 'cap-contact'],
  },
  howto: {
    mandatory: ['cap-process', 'cap-material'],
    optional: ['cap-contact', 'cap-quality'],
  },
};




