import { useState } from 'preact/hooks';
import type { TitaniumEvaluation } from '../../data/demo-rules';
import { SITE } from '../../config/site';

type MarketKey = 'na' | 'eu' | 'global';

interface Props {
  result: TitaniumEvaluation;
  keyword: string;
  market: MarketKey;
}

/** 第 3-4 周数据契约：随表单一起上报 4 个隐藏埋点字段。 */
export default function TitaniumLeadForm({ result, keyword, market }: Props) {
  const [state, setState] = useState<'idle' | 'sending' | 'ok' | 'err'>('idle');

  const submit = async (e: Event) => {
    e.preventDefault();
    const form = e.currentTarget as HTMLFormElement;
    const data = Object.fromEntries(new FormData(form).entries());
    setState('sending');
    try {
      const res = await fetch(SITE.rfqEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: 'titanium-audit',
          demo_keyword: keyword,
          demo_market: market,
          demo_score: result.totalScore,
          missing_groups: result.missingGroups,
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
        已收到。钛加工实体诊断报告与细分类目方案将在 1 个工作日内发送至你的邮箱。
      </div>
    );
  }

  return (
    <form onSubmit={submit} class="card p-3 grid gap-2 sm:grid-cols-2 w-full max-w-xl text-left">
      <input class="field" name="company" placeholder="企业名称 *" required />
      <input class="field" name="contact" placeholder="联系人 *" required />
      <input class="field" name="email" type="email" placeholder="企业邮箱 *" required />
      <input class="field" name="im" placeholder="微信 / WhatsApp / 电话" />
      {/* 隐藏埋点字段：demo_keyword / demo_market / demo_score / missing_groups */}
      <input type="hidden" name="demo_keyword" value={keyword} />
      <input type="hidden" name="demo_market" value={market} />
      <input type="hidden" name="demo_score" value={String(result.totalScore)} />
      <input type="hidden" name="missing_groups" value={result.missingGroups.join(',')} />
      <button type="submit" class="btn-primary sm:col-span-2 justify-center" disabled={state === 'sending'}>
        {state === 'sending' ? '提交中…' : state === 'err' ? '提交失败，请重试' : '提交并获取钛材词方案'}
      </button>
    </form>
  );
}
