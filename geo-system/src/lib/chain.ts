/**
 * GEO 链路拓扑：节点坐标 + 引用的边定义 + SVG 路径几何。
 * 看板链路图只依赖本文件的声明，新增边只需追加一条 EdgeDef。
 */

export interface ChainNode {
  layer: string;
  label: string;
  moduleKey: string;
  x: number;
  y: number;
}

export interface EdgeDef {
  /** 上游模块（箭头起点） */
  from: string;
  /** 下游模块（箭头终点） */
  to: string;
  /** 引用字段所在的模块 */
  holder: string;
  /** 引用字段名 */
  field: string;
}

export const NODE_W = 220;
export const NODE_H = 70;

export const CHAIN_NODES: ChainNode[] = [
  { layer: '01', label: '场景 / 身份', moduleKey: 'scenarios', x: 40, y: 30 },
  { layer: '02', label: '需求', moduleKey: 'demands', x: 320, y: 30 },
  { layer: '03', label: '意图', moduleKey: 'intents', x: 600, y: 30 },
  { layer: '04', label: '竞争 / 差异化', moduleKey: 'competitors', x: 880, y: 30 },
  { layer: '06', label: '实体权威', moduleKey: 'entities', x: 40, y: 200 },
  { layer: '05', label: '事实证据链', moduleKey: 'evidences', x: 320, y: 200 },
  { layer: '07', label: '结构化内容', moduleKey: 'contents', x: 600, y: 200 },
  { layer: '08', label: '索引 / 可发现', moduleKey: 'indexations', x: 880, y: 200 },
  { layer: 'C', label: '横切合规', moduleKey: 'compliance', x: 40, y: 370 },
  { layer: '09', label: '引用 / 推荐', moduleKey: 'citations', x: 320, y: 370 },
  { layer: '10', label: '行为 / 转化', moduleKey: 'actions', x: 600, y: 370 },
  { layer: '11', label: '测量 / 反馈', moduleKey: 'measurements', x: 880, y: 370 },
];

export const EDGE_DEFS: EdgeDef[] = [
  { from: 'scenarios', to: 'demands', holder: 'demands', field: 'scenarioIds' },
  { from: 'demands', to: 'intents', holder: 'intents', field: 'demandIds' },
  { from: 'demands', to: 'competitors', holder: 'competitors', field: 'demandIds' },
  { from: 'intents', to: 'contents', holder: 'contents', field: 'intentIds' },
  { from: 'demands', to: 'contents', holder: 'contents', field: 'demandIds' },
  { from: 'entities', to: 'evidences', holder: 'evidences', field: 'entityIds' },
  { from: 'evidences', to: 'contents', holder: 'contents', field: 'evidenceIds' },
  { from: 'contents', to: 'indexations', holder: 'indexations', field: 'contentIds' },
  { from: 'contents', to: 'citations', holder: 'citations', field: 'contentIds' },
  { from: 'contents', to: 'actions', holder: 'actions', field: 'contentIds' },
];

const center = (n: ChainNode) => ({ cx: n.x + NODE_W / 2, cy: n.y + NODE_H / 2 });

type EdgePoint = { x: number; y: number; side: 'left' | 'right' | 'top' | 'bottom' };

const edgePoint = (node: ChainNode, toward: { cx: number; cy: number }): EdgePoint => {
  const { cx, cy } = center(node);
  const dx = toward.cx - cx;
  const dy = toward.cy - cy;
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx > 0
      ? { x: node.x + NODE_W, y: cy, side: 'right' }
      : { x: node.x, y: cy, side: 'left' };
  }
  return dy > 0
    ? { x: cx, y: node.y + NODE_H, side: 'bottom' }
    : { x: cx, y: node.y, side: 'top' };
};

/** 两个节点之间的贝塞尔连线路径 */
export const chainPath = (a: ChainNode, b: ChainNode): string => {
  const p1 = edgePoint(a, center(b));
  const p2 = edgePoint(b, center(a));
  if (p1.side === 'left' || p1.side === 'right') {
    const mx = (p1.x + p2.x) / 2;
    return `M ${p1.x} ${p1.y} C ${mx} ${p1.y}, ${mx} ${p2.y}, ${p2.x} ${p2.y}`;
  }
  const my = (p1.y + p2.y) / 2;
  return `M ${p1.x} ${p1.y} C ${p1.x} ${my}, ${p2.x} ${my}, ${p2.x} ${p2.y}`;
};
