import { useState } from 'preact/hooks';
import { SITE } from '../../config/site';

export default function QuoteDrawer() {
  const [open, setOpen] = useState(false);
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
        body: JSON.stringify({ source: 'quote-drawer', ...data }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setState('ok');
    } catch {
      setState('err');
    }
  };

  return (
    <>
      <button class="btn-primary fixed bottom-5 right-5 z-40 shadow-lg shadow-black/40" onClick={() => setOpen(true)}>
        获取 RFQ 诊断与报价
      </button>

      {open && (
        <div class="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 sm:items-center sm:p-4" onClick={() => setOpen(false)}>
          <div
            class="card w-full max-w-lg p-5 max-h-[92vh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div class="flex items-start justify-between gap-4">
              <div>
                <div class="mono-label">RFQ Consultation</div>
                <h2 class="mt-1 text-lg font-bold">获取你的海外精准 RFQ 增长方案</h2>
              </div>
              <button class="btn-ghost px-2 py-1" onClick={() => setOpen(false)} aria-label="关闭">
                ✕
              </button>
            </div>

            {state === 'ok' ? (
              <p class="mt-4 text-sm text-signal">
                已收到，我们的工业增长顾问将在 1 个工作日内联系你，附上初步 AI 可见度评估。
              </p>
            ) : (
              <form onSubmit={submit} class="mt-4 grid gap-2.5">
                <input class="field" name="company" placeholder="企业名称 *" required />
                <input class="field" name="product" placeholder="核心产品（英文）*" required />
                <input class="field" name="contact" placeholder="联系人 *" required />
                <input class="field" name="email" type="email" placeholder="企业邮箱 *" required />
                <input class="field" name="im" placeholder="微信 / WhatsApp / 电话" />
                <textarea class="field h-20 resize-none" name="note" placeholder="当前主要出口市场 / 目标客户类型 / 期望上线时间" />
                <button type="submit" class="btn-primary justify-center" disabled={state === 'sending'}>
                  {state === 'sending' ? '提交中…' : state === 'err' ? '提交失败，请重试' : '提交并预约 1v1 诊断'}
                </button>
                <p class="text-[11px] text-steel">提交即表示同意我们通过上述方式与您联系。我们不做群发骚扰。</p>
              </form>
            )}
          </div>
        </div>
      )}
    </>
  );
}
