/**
 * config/keyword-rules.ts — 词法规则（全部为可配置默认值）
 *
 * 覆盖 SPEC §6（词法）、§4.2（密度榜参数）、§7（品牌词 TTL）。
 * 本文件是纯数据（无 I/O、无 env），引擎可直接引用。
 */

/** 标准号 / 型号 / 牌号保留模式：匹配优先于停用词剔除，且整体保留为单个不可拆分 token。 */
export interface KeepPattern {
  id: string;
  /** 必须带 `g` 或可用全局化处理；匹配前统一转小写 + 压缩空白 */
  pattern: RegExp;
  note: string;
}

/**
 * 顺序敏感：更具体的模式在前。
 * 必须覆盖 SPEC §6.2 的 5 个用例：ASTM A193 B7 / UNS S31600 / Grade 5 / DIN 912 / M8x30
 */
export const KEEP_PATTERNS: readonly KeepPattern[] = [
  {
    id: 'size-metric',
    pattern: /\bm\d+(?:\.\d+)?\s?[x×*]\s?\d+(?:\.\d+)?\b/gi,
    note: '公制规格，如 M8x30 / M6x20',
  },
  {
    id: 'spec-astm-ams',
    pattern: /\b(?:astm|ams)\s+[a-z]\d{1,4}(?:\s+[a-z]\d{1,4}){0,2}\b/gi,
    note: 'ASTM/AMS 标准 + 等级，如 ASTM A193 B7 / AMS 4928',
  },
  {
    id: 'spec-uns',
    pattern: /\buns\s+[a-z]\d{5}\b/gi,
    note: 'UNS 牌号，如 UNS S31600',
  },
  {
    id: 'spec-din',
    pattern: /\bdin\s+\d{2,5}\b/gi,
    note: 'DIN 标准号，如 DIN 912',
  },
  {
    id: 'grade-number',
    pattern: /\bgrade\s+\d{1,2}\b/gi,
    note: '材质等级，如 Grade 5 / Grade 2',
  },
  {
    id: 'spec-generic',
    pattern: /\b(?:iso|asme|sae|mil|en|jis|astm|ams)\s*[a-z]?\d[\d.a-z-]*\b/gi,
    note: '其它标准号（ISO/ASME/SAE/MIL/EN/JIS 等）',
  },
  {
    id: 'alloy-notation',
    pattern: /\bti[\s-]?\d{1,2}al[\s-]?\d{1,2}v\b/gi,
    note: '钛合金牌号记法，如 Ti-6Al-4V',
  },
];

/** 英文停用词（精简表）。角度：剔除后只影响密度统计，不影响「正文词数」口径（词数 = 同一分词器输出）。 */
export const EN_STOPWORDS: readonly string[] = [
  'a', 'about', 'above', 'after', 'again', 'against', 'all', 'also', 'am', 'an', 'and', 'any', 'are', 'as', 'at',
  'be', 'because', 'been', 'before', 'being', 'below', 'between', 'both', 'but', 'by',
  'can', 'could', 'did', 'do', 'does', 'doing', 'down', 'during',
  'each', 'few', 'for', 'from', 'further', 'had', 'has', 'have', 'having', 'he', 'her', 'here', 'hers', 'him', 'his', 'how',
  'i', 'if', 'in', 'into', 'is', 'it', 'its', 'itself', 'just', 'me', 'more', 'most', 'my',
  'no', 'nor', 'not', 'now', 'of', 'off', 'on', 'once', 'only', 'or', 'other', 'our', 'ours', 'out', 'over', 'own',
  'same', 'she', 'should', 'so', 'some', 'such', 'than', 'that', 'the', 'their', 'theirs', 'them', 'then', 'there',
  'these', 'they', 'this', 'those', 'through', 'too', 'under', 'until', 'up', 'very',
  'was', 'we', 'were', 'what', 'when', 'where', 'which', 'while', 'who', 'whom', 'why', 'will', 'with', 'would',
  'you', 'your', 'yours', 's', 't', 'don', 've', 'll', 're', 'd', 'm', 'isn', 'aren', 'wasn', 'weren', 'won', 'wouldn',
];

/** 中文停用词（精简表，独立于英文表）。 */
export const ZH_STOPWORDS: readonly string[] = [
  '的', '了', '和', '是', '在', '我', '有', '就', '不', '都', '也', '很', '到', '说', '要', '去', '你', '会', '着',
  '一个', '上', '没有', '看', '好', '自己', '这', '那', '与', '及', '或', '但', '并', '而', '且', '被', '把', '对',
  '为', '以', '于', '之', '其', '中', '内', '等', '可', '可以', '需要', '进行', '通过', '以及', '我们', '他们',
  '这个', '那个', '这些', '那些', '什么', '如何', '为什么', '因为', '所以', '如果', '但是', '然后', '还是',
  '已经', '可能', '应该', '能够', '使用', '用于', '包括', '例如', '根据', '按照', '关于', '对于', '由于',
];

/** 密度榜：n-gram 档位（1–5 词） */
export const DENSITY_NGRAM_SIZES: readonly number[] = [1, 2, 3, 4, 5];
/** 密度榜：每档取前 N */
export const DENSITY_TOP_N = 15;

/** 单词条进入密度榜的最小长度（1-gram 时生效；CJK 单字不受此限） */
export const DENSITY_SINGLE_TOKEN_MIN_CHARS = 2;

/** 目标词高亮匹配：精确短语 + 词形归一后匹配，不区分大小写（SPEC §12 未定项 4 的可配置默认值） */
export const TARGET_HIGHLIGHT_CASE_INSENSITIVE = true;

/** 品牌词判定缓存 TTL（毫秒，进程内 Map；SPEC §7 / §12 未定项 5） */
export const BRAND_CACHE_TTL_MS = 5 * 60 * 1000;

/** 中文分词：Intl.Segmenter 粒度（SPEC §6.3） */
export const CJK_SEGMENTER_GRANULARITY = 'word';

/** CJK 判定：用于中英混排分流 */
export const CJK_PATTERN = /[\u3400-\u4dbf\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/;

/**
 * 语义变体 / 同义表达组（V2 新增；纯本地词表，**不调用任何模型或收费 API**）。
 * 用途：判断"精确关键词缺失但存在合理语义变体"，避免为了覆盖词频而机械重复精确词。
 * 组内任一词出现，即视为该组被覆盖（可配置默认值）。
 */
export const SEMANTIC_VARIANTS: readonly (readonly string[])[] = [
  ['custom', 'oem', 'odm', 'made to order', 'bespoke', 'tailor-made'],
  ['part', 'parts', 'component', 'components', 'piece', 'pieces'],
  ['titanium', 'ti', 'ti-6al-4v', 'grade 5', 'grade 2', 'grade 23'],
  ['machining', 'machined', 'cnc', 'milling', 'turning', '5-axis'],
  ['manufacturer', 'manufacturing', 'maker', 'factory', 'supplier', 'mill'],
  ['precision', 'accurate', 'tight tolerance', 'high precision'],
  ['fastener', 'fasteners', 'bolt', 'bolts', 'screw', 'screws', 'nut', 'nuts'],
  ['flange', 'flanges', 'bracket', 'brackets', 'housing', 'housings'],
  ['quote', 'quotation', 'rfq', 'inquiry', 'enquiry'],
  ['quality', 'inspection', 'qc', 'qa', 'certification', 'certified'],
];

/**
 * 内容重复检测白名单：这些词必然高频重复，属正常专业表达，**不计入重复判定**。
 * （标准号 / 牌号 / 材料名 / 工艺名 / 站点自身品牌词）
 */
export const DUP_ALLOWLIST: readonly string[] = [
  'titanium', 'ti-6al-4v', 'grade 5', 'grade 2', 'grade 23', 'astm b348', 'astm a193 b7', 'ams 4928', 'iso 9001',
  'as9100', 'iatf 16949', 'rohs', 'cnc', 'machining', 'machined', 'component', 'components', 'part', 'parts',
  'precision', 'tolerance', 'specification', 'material', 'alloy', 'oem', 'odm', 'quote', 'rfq', 'inquiry',
  'fastener', 'fasteners', 'bolt', 'bolts', 'screw', 'screws', 'flange', 'bracket', 'housing',
];
