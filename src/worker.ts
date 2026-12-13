/**
 * Cloudflare Worker 入口 —— 静态资源 + RFQ 接口。
 *
 * 静态页面由 [assets] 提供的 ASSETS 绑定直接返回；
 * /api/rfq 由本 Worker 处理，转发到 RFQ_WEBHOOK_URL（未配置时仅记录日志）。
 */
interface Env {
  ASSETS: { fetch: (request: Request) => Promise<Response> };
  RFQ_WEBHOOK_URL?: string;
}

const JSON_HEADERS = { 'Content-Type': 'application/json' };

const handleRfq = async (request: Request, env: Env): Promise<Response> => {
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: { Allow: 'POST, OPTIONS' } });
  }
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ ok: false, error: 'method not allowed' }), {
      status: 405,
      headers: JSON_HEADERS,
    });
  }

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return new Response(JSON.stringify({ ok: false, error: 'invalid json' }), {
      status: 400,
      headers: JSON_HEADERS,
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
      headers: JSON_HEADERS,
      body: JSON.stringify(record),
    });
    if (!res.ok) {
      return new Response(JSON.stringify({ ok: false, error: 'webhook failed' }), {
        status: 502,
        headers: JSON_HEADERS,
      });
    }
  } else {
    console.log('[rfq]', JSON.stringify(record));
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: JSON_HEADERS });
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/rfq') {
      return handleRfq(request, env);
    }
    return env.ASSETS.fetch(request);
  },
};
