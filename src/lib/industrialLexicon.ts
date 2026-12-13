/**
 * 纯前端工业语义词库 —— 用于 Demo 的确定性评分与标签判定。
 * 不依赖后端大模型 API，零服务器成本。
 */

export const MATERIALS = [
  'titanium', 'aluminum', 'aluminium', 'stainless steel', 'carbon steel', 'brass',
  'copper', 'zinc', 'nickel', 'inconel', 'hastelloy', 'tungsten', 'magnesium',
  'peek', 'ptfe', 'acrylic', 'nylon', 'pvc', 'abs', 'polycarbonate', 'pa66', 'pom',
  'monel', 'invar', 'duplex', '304', '316l', '6061', '7075', 't6061', 'q345', 's355',
] as const;

export const PROCESSES = [
  'cnc machining', 'cnc', 'cnc turning', 'injection molding', 'die casting', 'stamping',
  'metal stamping', 'sheet metal fabrication', 'laser cutting', 'plasma cutting',
  '3d printing', 'sls printing', 'sla 3d printing', 'edm', 'wire edm', 'cnc milling',
  'grinding', 'surface grinding', 'milling', 'grinding services', 'vacuum casting',
  'lost wax casting', 'sand casting', 'die casting service', 'forging', 'cold forging',
  'extrusion', 'profile extrusion', 'tube bending', 'bending', 'stamping service',
] as const;

export const STANDARDS = [
  'din', 'iso', 'astm', 'ansi', 'asme', 'nace', 'api', 'en 10204', 'ams', 'rohs',
  'reach', 'ul', 'ce', 'fda', 'itar', 'nadcap', 'itf', 'ts 16949', 'iso 9001',
  'as9100', 'iata', 'eccn', 'tariff', 'htf', 'mil-spec', 'mil spec',
] as const;

export const TOLERANCES = [
  '±0.001', '±0.002', '±0.005', '0.001mm', '0.005mm', 'tolerance', 'micron',
  'um', 'tolerance ±0.01', 'tight tolerance', 'precision tolerance',
] as const;

export const BUYER_INTENT = [
  'supplier', 'manufacturer', 'factory', 'vendor', 'oem', 'odm', 'contract manufacturer',
  'custom', 'customized', 'wholesale', 'bulk', 'bulk order', 'procurement', 'rfq',
  'quote', 'quotation', 'price', 'cost', 'pricing', 'b2b', 'industrial',
  'sourcing', 'distributor', 'reseller', 'prototype', 'production run',
] as const;

export const RETAIL_SIGNALS = [
  'amazon', 'ebay', 'alibaba', 'aliexpress', 'wish', 'taobao', 'etsy', 'walmart',
  'price list', 'cheap', 'discount', 'coupon', 'free shipping', 'how to make',
  'diy', 'homemade', 'repair', 'near me', 'for sale', 'retail price', 'bulk packs',
  'dropship', 'royal mail', 'usps shipping',
] as const;

export const TRUST_SIGNALS = [
  'iso 9001', 'iso 13485', 'as9100', 'iatsf 16949', 'ts 16949', 'nadcap',
  'certified', 'certificate', 'inspection report', 'coc', 'mill test cert',
  'material certificate', 'patent', 'rohs', 'reach', 'compliance', 'audit',
  'capability', 'cmm', 'measurement', 'tolerance', 'calibration', 'qc', 'qa',
  'lead time', 'delivery', 'warranty', 'oem', 'factory direct',
] as const;

export type MarketKey = 'na' | 'eu' | 'global';

export const MARKETS: Record<MarketKey, { label: string; standardBias: string[]; engines: string[] }> = {
  na: {
    label: '北美市场',
    standardBias: ['astm', 'ansi', 'asme', 'nace', 'api', 'rohs', 'reach', 'ul', 'ce'],
    engines: ['Google AI Overview', 'ChatGPT Search', 'Perplexity'],
  },
  eu: {
    label: '欧洲市场',
    standardBias: ['din', 'en 10204', 'iso', 'ce', 'reach', 'rohs', 'rohs'],
    engines: ['Google AI Overview', 'ChatGPT', 'Perplexity', 'Copilot'],
  },
  global: {
    label: '全球综合',
    standardBias: ['iso', 'astm', 'din', 'ansi', 'asme'],
    engines: ['Google AI Overview', 'ChatGPT', 'Gemini', 'Perplexity', 'Copilot'],
  },
};

export const containsAny = (haystack: string, needles: readonly string[]): number =>
  needles.reduce((acc, n) => (haystack.includes(n) ? acc + 1 : acc), 0);

export const hasAny = (haystack: string, needles: readonly string[]): boolean =>
  needles.some((n) => haystack.includes(n));

/** 稳定的字符串散列，保证同一输入始终得到同一评分 */
export const hashString = (input: string): number => {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
};
