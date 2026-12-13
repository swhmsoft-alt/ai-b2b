/**
 * 钛加工垂直版 Demo 规则库 —— 纯前端确定性评分，零后端成本。
 * 供第 3-4 周无痛切换真实 API：保持 evaluateTitaniumInput 返回结构不变。
 */

export interface TitaniumRuleGroup {
  id: 'grade' | 'standard' | 'process' | 'compliance';
  label: string;
  weight: number;
  tokens: string[];
  missingTip: string;
}

export const TITANIUM_DEMO_RULES: TitaniumRuleGroup[] = [
  {
    id: 'grade',
    label: '钛材牌号实体完整度',
    weight: 30,
    tokens: ['gr1', 'gr2', 'gr5', 'grade 2', 'grade 5', 'ti-6al-4v', 'gr7', 'gr12'],
    missingTip:
      '未声明具体钛合金牌号（如 Grade 2 / Ti-6Al-4V），大模型在推荐供应商时会直接跳过泛词站点。',
  },
  {
    id: 'standard',
    label: '国际标准与规格边界',
    weight: 25,
    tokens: ['din', 'iso', 'astm', 'b348', 'b381', 'm1', 'm36', 'metric'],
    missingTip: '缺少欧洲 DIN 或国际 ISO / ASTM 对应标准声明，难以承接欧美分销商的批量核价单。',
  },
  {
    id: 'process',
    label: '按图定制与工艺声明',
    weight: 25,
    tokens: ['drawing', 'cnc', '5-axis', 'turning', 'milling', 'custom', 'oem', 'step', 'iges'],
    missingTip: '未明确支持按客户图纸（STEP/IGES/PDF）定制加工，容易混入低价值的零售散单询盘。',
  },
  {
    id: 'compliance',
    label: '材料合规、包装与保密机制',
    weight: 20,
    tokens: ['mtc', 'en 10204', '3.1', 'lot traceability', 'nda', 'packaging', 'lead time'],
    missingTip:
      '缺乏炉批号追溯、材质证明（EN 10204 3.1）、包装标准及签图前 NDA 保密声明，海外采购信任门槛过高。',
  },
];

export const RETAIL_NOISE_TOKENS = [
  'amazon',
  'ebay',
  'cheap',
  'single piece',
  'diy',
  'motorcycle color',
  'rainbow bolt',
];

export interface TitaniumBreakdownItem {
  id: TitaniumRuleGroup['id'];
  label: string;
  score: number;
  maxScore: number;
  hit: boolean;
  tip: string;
}

export interface TitaniumEvaluation {
  totalScore: number;
  isRetailNoise: boolean;
  standardFocus: string;
  breakdown: TitaniumBreakdownItem[];
  missingGroups: TitaniumRuleGroup['id'][];
}

export function evaluateTitaniumInput(
  keyword: string,
  market: 'na' | 'eu' | 'global',
): TitaniumEvaluation {
  const normalized = keyword.toLowerCase();
  const isRetailNoise = RETAIL_NOISE_TOKENS.some((t) => normalized.includes(t));

  const breakdown: TitaniumBreakdownItem[] = TITANIUM_DEMO_RULES.map((group) => {
    const hit = group.tokens.some((t) => normalized.includes(t));
    return {
      id: group.id,
      label: group.label,
      score: hit ? group.weight : Math.round(group.weight * 0.25),
      maxScore: group.weight,
      hit,
      tip: hit ? '已具备基础实体锚点，建议在 Schema 中绑定对应目录节点。' : group.missingTip,
    };
  });

  const rawScore = breakdown.reduce((sum, item) => sum + item.score, 0);
  const totalScore = isRetailNoise ? Math.min(rawScore, 38) : rawScore;
  const standardFocus =
    market === 'eu' ? 'DIN / ISO 双标准（M1–M36）' : 'ASTM / ISO 通用标准';

  const missingGroups = breakdown
    .filter((item) => !item.hit)
    .map((item) => item.id);

  return { totalScore, isRetailNoise, standardFocus, breakdown, missingGroups };
}
