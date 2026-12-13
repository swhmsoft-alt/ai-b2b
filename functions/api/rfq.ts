/**
 * Cloudflare Pages Function —— RFQ 表单接收端点（默认 /api/rfq）。
 * 若设置了环境变量 RFQ_WEBHOOK_URL，则转发到该 Webhook（飞书/企业微信/自建 CRM）。
 * 未配置时仅记录日志并返回成功，便于前期验证留资链路。
 */
interface Env {
  RFQ_WEBHOOK_URL?: string;
}

interface EventContext {
  request: Request;
  env: Env;
}

export const onRequestPost = async (context: EventContext): Promise<Response> => {
  const { request, env } = context;

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'invalid json' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const record = {
    receivedAt: new Date().toISOString(),
    userAgent: request.headers.get('user-agent') ?? '',
    ip: request.headers.get('cf-connecting-ip') ?? '',
    data: payload,
  };

  if (env.RFQ_WEBHOOK_URL) {
    const res = await fetch(env.RFQ_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(record),
    });
    if (!res.ok) {
      return new Response(JSON.stringify({ ok: false, error: 'webhook failed' }), {
        status: 502,
        headers: { 'Content-Type': 'application/json' },
      });
    }
  } else {
    console.log('[rfq]', JSON.stringify(record));
  }

  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
};

export const onRequestOptions = async (): Promise<Response> =>
  new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } });
