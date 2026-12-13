import { useState } from 'preact/hooks';
import {
  MATERIALS,
  PROCESSES,
  STANDARDS,
  BUYER_INTENT,
  RETAIL_SIGNALS,
  containsAny,
} from '../../lib/industrialLexicon';

type Tag = 'oem' | 'retail' | 'thin' | 'good';

interface Verdict {
  word: string;
  tag: Tag;
  score: number;
  reason: string;
  rewrite: string;
}

const TAG_META: Record<Tag, { label: string; cls: string }> = {
  oem: { label: '[高价值OEM词]', cls: 'bg-signal/15 text-signal border-signal/30' },
  retail: { label: '[低质C端零售词]', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  thin: { label: '[缺少标准/材质修饰]', cls: 'bg-amber-signal/15 text-amber-signal border-amber-signal/30' },
  good: { label: '[已达标]', cls: 'bg-steel-blue/15 text-steel-blue border-steel-blue/30' },
};

const judge = (raw: string): Verdict => {
  const word = raw.trim().toLowerCase();
  const material = MATERIALS.find((m) => word.includes(m));
  const process = PROCESSES.find((p) => word.includes(p));
  const standard = STANDARDS.find((s) => word.includes(s));
  const intent = containsAny(word, BUYER_INTENT);
  const retail = containsAny(word, RETAIL_SIGNALS);

  if (retail) {
    return {
      word: raw.trim(),
      tag: 'retail',
      score: 12,
      reason: '命中零售/电商平台信号，采购意图为 C 端散单',
      rewrite: '建议替换为：industrial precision parts supplier OEM bulk procurement',
    };
  }

  const anchors = [material, process, standard].filter(Boolean).length;
  if (anchors >= 2 && (intent || standard)) {
    return {
      word: raw.trim(),
      tag: 'oem',
      score: 92,
      reason: '同时命中材质/工艺/标准语义锚点，具备批量采购意图',
      rewrite: '建议补充：MOQ、产能、认证、交期与检测报告字段',
    };
  }
  if (anchors === 1) {
    const anchor = material ?? process ?? standard;
    return {
      word: raw.trim(),
      tag: 'thin',
      score: 61,
      reason: '仅命中单一语义锚点，长尾竞争激烈',
      rewrite: `建议改写为：custom ${anchor} parts supplier ISO 9001 OEM precision tolerance`,
    };
  }
  return {
    word: raw.trim(),
    tag: 'thin',
    score: 38,
    reason: '缺少材质 / 工艺 / 行业标准修饰符，AI 难以抽取实体',
    rewrite: '建议改写为：Custom titanium CNC machined parts DIN 912 precision ±0.01mm factory',
  };
};

export default function KeywordValueCleaner() {
  const [input, setInput] = useState('');
  const [results, setResults] = useState<Verdict[] | null>(null);

  const analyze = (e: Event) => {
    e.preventDefault();
    const words = input
      .split(/[\n,，;；]+/)
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 10);
    if (words.length === 0) return;
    setResults(words.map(judge));
  };

  return (
    <div class="grid gap-3 lg:grid-cols-12">
      <form onSubmit={analyze} class="card p-4 lg:col-span-4 space-y-3">
        <div class="mono-label">Paste Keywords (5-10)</div>
        <textarea
          class="field h-40 resize-none font-mono text-xs"
          placeholder={'custom cnc parts\ncnc machining titanium supplier\ncheap metal parts amazon\naluminium die casting'}
          value={input}
          onInput={(e) => setInput((e.target as HTMLTextAreaElement).value)}
        />
        <button type="submit" class="btn-primary w-full justify-center">
          清洗商业价值标签
        </button>
        <p class="text-[11px] text-steel">纯前端工业词库判定，无数据上传。</p>
      </form>

      <div class="lg:col-span-8 space-y-2">
        {!results && (
          <div class="card p-6 flex items-center justify-center min-h-[200px] text-steel text-sm">
            粘贴你正在投流或优化的英文关键词，结果将在此呈现
          </div>
        )}
        {results && (
          <div class="space-y-2">
            {results.map((r) => (
              <div key={r.word} class="card p-3 flex flex-col gap-2">
                <div class="flex items-center justify-between gap-3">
                  <span class="mono-data text-sm text-ice">{r.word}</span>
                  <span class={`text-[11px] px-2 py-0.5 rounded border ${TAG_META[r.tag].cls}`}>
                    {TAG_META[r.tag].label}
                  </span>
                </div>
                <div class="flex items-center gap-3">
                  <div class="h-1 flex-1 bg-slate-line rounded overflow-hidden">
                    <div
                      class={`h-full ${r.tag === 'oem' ? 'bg-signal' : r.tag === 'retail' ? 'bg-rose-500' : 'bg-amber-signal'}`}
                      style={{ width: `${r.score}%` }}
                    />
                  </div>
                  <span class="mono-data text-xs text-steel">{r.score}/100</span>
                </div>
                <p class="text-xs text-steel">{r.reason}</p>
                <p class="mono-data text-[11px] text-signal/90">{r.rewrite}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
