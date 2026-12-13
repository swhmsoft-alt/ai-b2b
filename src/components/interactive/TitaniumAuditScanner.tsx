import { useState } from 'preact/hooks';
import { evaluateTitaniumInput, type TitaniumEvaluation } from '../../data/demo-rules';
import TitaniumLeadForm from './TitaniumLeadForm';

type MarketKey = 'na' | 'eu' | 'global';

const MARKETS: Record<MarketKey, string> = {
  na: '北美市场',
  eu: '欧洲市场',
  global: '全球综合',
};

const scoreColor = (v: number) =>
  v >= 70 ? 'text-signal' : v >= 45 ? 'text-amber-signal' : 'text-rose-400';

export default function TitaniumAuditScanner() {
  const [keyword, setKeyword] = useState('');
  const [market, setMarket] = useState<MarketKey>('eu');
  const [result, setResult] = useState<TitaniumEvaluation | null>(null);

  const run = (e: Event) => {
    e.preventDefault();
    if (!keyword.trim()) return;
    setResult(evaluateTitaniumInput(keyword.trim(), market));
  };

  return (
    <div class="grid gap-3 lg:grid-cols-12">
      <form onSubmit={run} class="card p-4 lg:col-span-5 space-y-3">
        <div class="mono-label">Titanium Vertical · Input</div>
        <div class="space-y-1.5">
          <label class="mono-label" for="ti-kw">
            英文主推词 / 域名核心词
          </label>
          <input
            id="ti-kw"
            class="field"
            placeholder="Grade 5 Titanium Fasteners DIN933 MTC 3.1"
            value={keyword}
            onInput={(e) => setKeyword((e.target as HTMLInputElement).value)}
          />
        </div>
        <div class="space-y-1.5">
          <label class="mono-label" for="ti-market">
            目标出口市场
          </label>
          <select
            id="ti-market"
            class="field"
            value={market}
            onChange={(e) => setMarket((e.target as HTMLSelectElement).value as MarketKey)}
          >
            {Object.entries(MARKETS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" class="btn-primary w-full justify-center">
          开始钛材实体诊断 →
        </button>
        <p class="text-[11px] text-steel leading-relaxed">
          纯前端规则引擎，同一输入始终得到同一评分；不接入大模型，不上传任何数据。
        </p>
      </form>
      <div class="lg:col-span-7 space-y-3">
        {!result && (
          <div class="card p-6 flex items-center justify-center min-h-[220px] text-steel text-sm">
            输入英文主推词 · 牌号 / 标准 / 工艺 / 合规四项实体评分卡将在此呈现
          </div>
        )}
        {result && (
          <>
            <div class="bento-grid">
              <div class="card p-4 lg:col-span-4">
                <div class="mono-label">Supply-Side Score</div>
                <div class="mono-data text-4xl font-bold mt-1">
                  <span class={scoreColor(result.totalScore)}>{result.totalScore}</span>
                  <span class="text-steel text-lg">/100</span>
                </div>
                <p class="mono-data text-xs text-steel mt-2">标准口径：{result.standardFocus}</p>
              </div>
              <div class="card p-4 lg:col-span-8 grid grid-cols-2 gap-3">
                {result.breakdown.map((b) => (
                  <div key={b.id} class="border border-slate-line rounded-lg p-3">
                    <div class="mono-label">{b.label}</div>
                    <div class="mono-data text-2xl font-bold mt-1">
                      <span class={scoreColor(b.score)}>{b.score}</span>
                      <span class="text-steel text-sm">/{b.maxScore}</span>
                    </div>
                    <div class="h-1 bg-slate-line rounded mt-2 overflow-hidden">
                      <div
                        class={`h-full ${b.hit ? 'bg-signal' : 'bg-amber-signal'}`}
                        style={{ width: `${Math.round((b.score / b.maxScore) * 100)}%` }}
                      />
                    </div>
                    <p class="text-[11px] text-steel mt-2 leading-relaxed">{b.tip}</p>
                  </div>
                ))}
              </div>
            </div>
            {result.isRetailNoise && (
              <div class="card p-4 border-amber-signal/40">
                <div class="mono-label">Retail Noise Detected</div>
                <p class="text-sm text-ice mt-1">
                  该词含零售 / 改装 / 单件采购信号，总分已按零售噪声封顶 38 分。钛加工出海应主推
                  DIN / ASTM 标准件与按图定制，避开 C 端改装词。
                </p>
              </div>
            )}
            <div class="card p-4 space-y-3">
              <div class="mono-label">Lead Capture · 细分类目留资埋点</div>
              <TitaniumLeadForm result={result} keyword={keyword.trim()} market={market} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
