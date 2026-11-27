// Cloudflare Worker entry (module syntax). Deploy:
//   cd relay && npx wrangler deploy
//   npx wrangler secret put AF_S2S_TOKEN
// and set APP_ID / ALLOWED_ORIGINS as vars in wrangler.toml (see relay/wrangler.toml.example).
import { handleRelay } from './core.mjs';

export default {
  async fetch(request, env) {
    const out = await handleRelay({
      method: request.method,
      path: new URL(request.url).pathname,
      headers: { origin: request.headers.get('origin') || '' },
      bodyText: request.method === 'POST' ? await request.text() : '',
      clientIp: request.headers.get('cf-connecting-ip') || undefined,
    }, env);
    return new Response(out.body || null, { status: out.status, headers: out.headers });
  },
};
