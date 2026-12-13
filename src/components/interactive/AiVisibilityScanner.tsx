import { useEffect, useState } from 'preact/hooks';
import {
  MATERIALS,
  PROCESSES,
  STANDARDS,
  TOLERANCES,
  BUYER_INTENT,
  TRUST_SIGNALS,
  MARKETS,
  containsAny,
  hashString,
  type MarketKey,
} from '../../lib/industrialLexicon';
import { SITE } from '../../config/site';

type Variant = 'mini' | 'full';

interface Props {
  variant?: Variant;
  initialUrl?: string;
  initialKeyword?: string;
  initialMarket?: MarketKey;
}

interface Metrics {
  overall: number;
  entityCoverage: number;
  specStructured: number;
  aiConfidence: number;
  gapKeywords: string[];
  competitorGap: string[];
  standardHits: string[];
  materialHits: string[];
  processHits: string[];
  engineCount: number;
}

const PROGRESS_STEPS = [
  '正在解析工业实体语义…',
  '正在模拟 ChatGPT / Google AI 引用权重…',
  '正在比对欧美采购商搜索意图…',
];

const ENGINE_ALIAS: Record<MarketKey, string> = {
  na: 'Google AI Overview / ChatGPT Search / Perplexity',
  eu: 'Google AI Overview / ChatGPT / Perplexity / Copilot',
  global: 'Google AI Overview / ChatGPT / Gemini / Perplexity / Copilot',
};

const clamp = (n: number, min = 0, max = 100) => Math.max(min, Math.min(max, Math.round(n)));

const normalizeUrl = (raw: string): string =>
  raw.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();

function computeMetrics(url: string, keyword: string, market: MarketKey): Metrics {
  const domain = normalizeUrl(url);
  const kw = keyword.toLowerCase().trim();
  const seed = hashString(`${domain}|${kw}|${market}`);

  const materialHits = MATERIALS.filter((m) => kw.includes(m));
  const rawProcessHits = PROCESSES.filter((p) => kw.includes(p));
  const processHits = rawProcessHits.filter(
    (p) => !(p === 'cnc' && rawProcessHits.some((other) => other !== 'cnc' && other.startsWith('cnc '))),
  );
  const standardHits = STANDARDS.filter((s) => kw.includes(s));
  const toleranceHits = TOLERANCES.filter((t) => kw.includes(t));
  const intentHits = containsAny(kw, BUYER_INTENT);
  const trustHits = containsAny(kw, TRUST_SIGNALS);
  const retailHits = containsAny(kw, ['amazon', 'ebay', 'cheap', 'retail', 'near me', 'diy']);

  const anchors = materialHits.length * 18 + processHits.length * 16 + standardHits.length * 14;
  const entityCoverage = clamp(18 + anchors + intentHits * 6 - retailHits * 4 + (seed % 9) - 4);
  const specStructured = clamp(22 + toleranceHits.length * 22 + trustHits * 11 + standardHits.length * 5 + (seed % 7) - 3);

  const marketBias = MARKETS[market].standardBias;
  const biasHit = standardHits.filter((s) => marketBias.includes(s)).length;
  const aiConfidence = clamp(24 + biasHit * 16 + standardHits.length * 5 + materialHits.length * 4 + (seed % 6) - 3);

  const overall = clamp(entityCoverage * 0.4 + specStructured * 0.3 + aiConfidence * 0.3);

  const mat = materialHits[0] ?? 'your-material';
  const proc = processHits[0] ?? 'cnc machining';
  const std = standardHits[0] ?? (market === 'eu' ? 'DIN 912' : 'ASTM A193');

  const gapKeywords = [
    `${mat} ${proc} supplier ${std} certified manufacturer`,
    `custom ${mat} ${proc} OEM ${market === 'eu' ? 'DIN' : 'ASTM'} tolerance ±0.01mm`,
    `${proc} ISO 9001 factory ${mat} prototype to production`,
    `wholesale ${mat} ${proc} bulk order capacity ${std} material certificate`,
    `on-demand ${proc} ${mat} ${std} inspection report lead time`,
  ];

  const competitorGap = [
    '竞品 A：仅发布无参数产品页，AI 无法抽取实体属性',
    '竞品 B：缺 Schema.org Product 结构化数据，引用置信度低于阈值',
    '竞品 C：长尾词被 C 端零售页占据，采购意图信号污染',
    `建议动作：为 ${mat} × ${proc} 建立 ${std} 语义矩阵并申请引用位`,
  ];

  return {
    overall,
    entityCoverage,
    specStructured,
    aiConfidence,
    gapKeywords,
    competitorGap,
    standardHits,
    materialHits,
    processHits,
    engineCount: MARKETS[market].engines.length,
  };
}

export default function AiVisibilityScanner({
  variant = 'full',
  initialUrl = '',
  initialKeyword = '',
  initialMarket = 'na',
}: Props) {
  const [url, setUrl] = useState(initialUrl);
  const [keyword, setKeyword] = useState(initialKeyword);
  const [market, setMarket] = useState<MarketKey>(initialMarket);
  const [phase, setPhase] = useState<'idle' | 'running' | 'done'>('idle');
  const [step, setStep] = useState(0);
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [unlocked, setUnlocked] = useState(false);

  useEffect(() => {
    if (phase !== 'running') return;
    const timers: number[] = [];
    PROGRESS_STEPS.forEach((_, i) => {
      timers.push(window.setTimeout(() => setStep(i), i * 520));
    });
    timers.push(
      window.setTimeout(() => {
        setMetrics(computeMetrics(url, keyword, market));
        setPhase('done');
      }, 1580),
    );
    return () => timers.forEach(clearTimeout);
  }, [phase]);

  useEffect(() => {
    if (variant !== 'full') return;
    const params = new URLSearchParams(window.location.search);
    const q = params.get('kw');
    const u = params.get('url');
    const m = params.get('market') as MarketKey | null;
    if (u) setUrl(u);
    if (q) setKeyword(q);
    if (m && m in MARKETS) setMarket(m);
    if (q && u) setPhase('running');
  }, []);

  const run = (e: Event) => {
    e.preventDefault();
    if (!keyword.trim()) return;
    // mini 变体没有域名输入框，允许使用占位域名参与演算
    if (variant === 'full' && !url.trim()) return;
    setMetrics(null);
    setUnlocked(false);
    setStep(0);
    setPhase('running');
  };

  const scoreColor = (v: number) => (v >= 70 ? 'text-signal' : v >= 45 ? 'text-amber-signal' : 'text-rose-400');

  if (variant === 'mini') {
    return (
      <form onSubmit={run} class="card p-4 space-y-3">
        <div class="mono-label">Free AI Visibility Scan</div>
        <p class="text-sm text-steel leading-relaxed">
          输入你的英文核心产品词（如 Custom CNC Titanium Parts），3 秒测算海外采购商 AI 搜索推荐率。
        </p>
        <input
          class="field"
          placeholder="Custom CNC Titanium Parts"
          value={keyword}
          onInput={(e) => setKeyword((e.target as HTMLInputElement).value)}
        />
        <button type="submit" class="btn-primary w-full justify-center" disabled={phase === 'running'}>
          {phase === 'running' ? '测算中…' : '3 秒测算推荐率 →'}
        </button>
        {phase === 'done' && metrics && (
          <div class="border border-slate-line rounded p-3 space-y-1">
            <div class="mono-label">AI Recommendation Rate</div>
            <div class="mono-data text-3xl font-bold">
              <span class={scoreColor(metrics.aiConfidence)}>{metrics.aiConfidence}</span>
              <span class="text-steel text-sm">/100</span>
            </div>
            <p class="text-[11px] text-steel">
              实体词覆盖率 {metrics.entityCoverage}% · 参数结构化 {metrics.specStructured}%
            </p>
          </div>
        )}
        <a
          class="text-[11px] text-steel hover:text-signal transition-colors block text-center"
          href={`/tools/ai-visibility-audit/?kw=${encodeURIComponent(keyword || 'custom cnc parts')}`}
        >
          前往完整诊断工作台 →
        </a>
      </form>
    );
  }

  return (
    <div class="grid gap-3 lg:grid-cols-12">
      <form onSubmit={run} class="card p-4 lg:col-span-5 space-y-3">
        <div class="mono-label">Input Parameters</div>
        <div class="space-y-1.5">
          <label class="mono-label" for="scan-url">工厂官网域名</label>
          <input
            id="scan-url"
            class="field"
            placeholder="www.your-factory.com"
            value={url}
            onInput={(e) => setUrl((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="space-y-1.5">
          <label class="mono-label" for="scan-kw">核心主打产品（英文）</label>
          <input
            id="scan-kw"
            class="field"
            placeholder="Custom CNC Titanium Parts"
            value={keyword}
            onInput={(e) => setKeyword((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="space-y-1.5">
          <label class="mono-label" for="scan-market">目标出口市场</label>
          <select
            id="scan-market"
            class="field"
            value={market}
            onChange={(e) => setMarket((e.target as HTMLSelectElement).value as MarketKey)}
          >
            {Object.entries(MARKETS).map(([k, m]) => (
              <option key={k} value={k}>
                {m.label}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" class="btn-primary w-full justify-center" disabled={phase === 'running'}>
          {phase === 'running' ? '演算中…' : '开始 AI 可见度诊断'}
        </button>
        <p class="text-[11px] text-steel leading-relaxed">
          纯前端规则引擎 + 工业词库模拟，结果确定可复现，不上传任何数据。
        </p>
      </form>

      <div class="lg:col-span-7 space-y-3">
        {phase === 'idle' && (
          <div class="card p-6 flex items-center justify-center min-h-[220px] text-steel text-sm">
            等待输入参数 · 诊断看板将在此呈现
          </div>
        )}

        {phase === 'running' && (
          <div class="card p-6 min-h-[220px] space-y-3">
            <div class="mono-label">Simulating</div>
            <div class="space-y-2">
              {PROGRESS_STEPS.map((s, i) => (
                <div key={s} class="flex items-center gap-3">
                  <span
                    class={`h-2 w-2 rounded-full ${
                      i < step ? 'bg-signal' : i === step ? 'bg-amber-signal animate-pulse' : 'bg-slate-line'
                    }`}
                  />
                  <span class={`text-sm ${i === step ? 'text-ice' : 'text-steel'}`}>{s}</span>
                </div>
              ))}
            </div>
            <div class="h-1 w-full bg-slate-line overflow-hidden rounded">
              <div
                class="h-full bg-signal transition-all duration-500"
                style={{ width: `${Math.round(((step + 1) / PROGRESS_STEPS.length) * 100)}%` }}
              />
            </div>
          </div>
        )}

        {phase === 'done' && metrics && (
          <>
            <div class="bento-grid">
              <div class="card p-4 lg:col-span-4">
                <div class="mono-label">Composite Score</div>
                <div class="mono-data text-4xl font-bold mt-1">
                  <span class={scoreColor(metrics.overall)}>{metrics.overall}</span>
                  <span class="text-steel text-lg">/100</span>
                </div>
                <p class="text-xs text-steel mt-2">
                  {metrics.overall >= 70
                    ? '基础良好，但长尾采购词仍有缺口'
                    : metrics.overall >= 45
                      ? '中等偏弱：在 AI 推荐位几乎不可见'
                      : '高危：欧美采购商通过 AI 检索时不会推荐你'}
                </p>
              </div>

              <div class="card p-4 lg:col-span-8 grid grid-cols-3 gap-3">
                {[
                  { k: '实体词覆盖率', v: metrics.entityCoverage },
                  { k: '技术参数结构化得分', v: metrics.specStructured },
                  { k: 'AI 推荐置信度', v: metrics.aiConfidence },
                ].map((m) => (
                  <div key={m.k} class="border border-slate-line rounded-lg p-3">
                    <div class="mono-label">{m.k}</div>
                    <div class="mono-data text-2xl font-bold mt-1">
                      <span class={scoreColor(m.v)}>{m.v}</span>
                      <span class="text-steel text-sm">%</span>
                    </div>
                    <div class="h-1 bg-slate-line rounded mt-2 overflow-hidden">
                      <div class="h-full bg-steel-blue" style={{ width: `${m.v}%` }} />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div class="bento-grid">
              <div class="card p-4 lg:col-span-6">
                <div class="mono-label">Entity Anchors Detected</div>
                <div class="flex flex-wrap gap-1.5 mt-2">
                  {metrics.materialHits.map((t) => (
                    <span key={t} class="text-[11px] px-2 py-0.5 rounded bg-steel-blue/15 border border-steel-blue/30">
                      {t}
                    </span>
                  ))}
                  {metrics.processHits.map((t) => (
                    <span key={t} class="text-[11px] px-2 py-0.5 rounded bg-signal/15 text-signal border border-signal/30">
                      {t}
                    </span>
                  ))}
                  {metrics.standardHits.map((t) => (
                    <span key={t} class="text-[11px] px-2 py-0.5 rounded bg-amber-signal/15 text-amber-signal border border-amber-signal/30">
                      {t}
                    </span>
                  ))}
                  {metrics.materialHits.length + metrics.processHits.length + metrics.standardHits.length === 0 && (
                    <span class="text-[11px] text-rose-400">未识别到任何工业语义锚点（材质 / 工艺 / 标准）</span>
                  )}
                </div>
              </div>
              <div class="card p-4 lg:col-span-6">
                <div class="mono-label">AI Engines Simulated</div>
        <p class="text-sm text-ice mt-2">{ENGINE_ALIAS[market]}</p>
                <p class="mono-data text-xs text-steel mt-1">
                  {metrics.engineCount} 个 AI 检索入口 · {MARKETS[market].label}
                </p>
              </div>
            </div>

            <div class="card p-4 space-y-3">
              <div class="mono-label">Locked Section · 30% 可见 / 70% 需解锁</div>
              <div class="relative">
                <div class="lock-blur space-y-2" aria-hidden="true">
                  <div class="card p-3 space-y-1.5">
                    <div class="mono-label">高意向采购商长尾词缺口清单</div>
                    {metrics.gapKeywords.map((k) => (
                      <p key={k} class="mono-data text-xs text-ice">· {k}</p>
                    ))}
                  </div>
                  <div class="card p-3 space-y-1.5">
                    <div class="mono-label">竞品 AI 引用拦截方案</div>
                    {metrics.competitorGap.map((k) => (
                      <p key={k} class="text-xs text-ice">· {k}</p>
                    ))}
                  </div>
                </div>
                <div class="absolute inset-0 flex items-center justify-center">
                  <div class="text-center px-4">
                    <div class="mono-label mb-2">Full Report Locked</div>
                    <p class="text-sm text-ice mb-3">
                      解锁《完整版海外采购词缺口与 AI 引用优化方案》（含 PDF 诊断报告）
                    </p>
                    {!unlocked ? (
                      <button class="btn-primary" onClick={() => setUnlocked(true)}>
                        填写企业信息解锁完整诊断
                      </button>
                    ) : (
                      <LeadForm metrics={metrics} />
                    )}
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function LeadForm({ metrics }: { metrics: Metrics }) {
  const [state, setState] = useState<'idle' | 'sending' | 'ok' | 'err'>('idle');

  const submit = async (e: Event) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const data = Object.fromEntries(new FormData(form).entries());
    setState('sending');
    try {
      const endpoint = SITE.rfqEndpoint;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'ai-visibility-audit',
          metrics: {
            overall: metrics.overall,
            entityCoverage: metrics.entityCoverage,
            specStructured: metrics.specStructured,
            aiConfidence: metrics.aiConfidence,
          },
          ...data,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setState('ok');
    } catch {
      setState('err');
    }
  };

  if (state === 'ok') {
    return (
      <div class="card p-3 text-sm text-signal border-signal/40">
        已收到。完整诊断报告与长尾词缺口清单将在 1 个工作日内发送至你的邮箱。
      </div>
    );
  }

  return (
    <form onSubmit={submit} class="card p-3 grid gap-2 sm:grid-cols-2 w-full max-w-xl text-left">
      <input class="field" name="company" placeholder="企业名称 *" required />
      <input class="field" name="contact" placeholder="联系人 *" required />
      <input class="field" name="email" type="email" placeholder="企业邮箱 *" required />
      <input class="field" name="im" placeholder="微信 / WhatsApp / 电话" />
      <button type="submit" class="btn-primary sm:col-span-2 justify-center" disabled={state === 'sending'}>
        {state === 'sending' ? '提交中…' : state === 'err' ? '提交失败，请重试' : '解锁并发送完整报告'}
      </button>
    </form>
  );
}
