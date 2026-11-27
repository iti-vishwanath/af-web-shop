// Framework-free relay core shared by the Node server and the Cloudflare Worker.
//
// Why a relay: the S2S API needs `Authorization: Bearer <token>`. A token in public JavaScript is a leaked token,
// and AppsFlyer does not document CORS for the endpoint. The relay keeps the token server-side, answers CORS for
// your site only, adds the real client IP, and forwards to events.appsflyer.com.
//
//   POST /event   -> {base}/v2.0/s2s/inapps/app/web/{APP_ID}
//   POST /visit   -> {base}/v2.0/s2s/visits/app/web/{APP_ID}
//
// env: AF_S2S_TOKEN (required), APP_ID (required, e.g. website-yourname.github.io),
//      ALLOWED_ORIGINS (comma list, required; "*" only for local experiments), AF_BASE_URL (optional)

export const MAX_BODY = 8 * 1024;

function corsHeaders(origin, allowed) {
  const ok = allowed.includes('*') || allowed.includes(origin);
  return ok ? { 'Access-Control-Allow-Origin': allowed.includes('*') ? '*' : origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600', Vary: 'Origin' } : null;
}

export const isPublicIp = (ip) => !/^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|0\.|::1$|fe80:|f[cd][0-9a-f]{2}:)/i.test(String(ip).trim());

const json = (status, obj, extra = {}) => ({ status, headers: { 'Content-Type': 'application/json', ...extra }, body: JSON.stringify(obj) });

/**
 * @param {{method: string, path: string, headers: Record<string,string>, bodyText: string, clientIp?: string}} req  header names lower-case
 * @param {{AF_S2S_TOKEN?: string, APP_ID?: string, ALLOWED_ORIGINS?: string, AF_BASE_URL?: string}} env
 * @param {typeof fetch} fetchImpl
 * @returns {Promise<{status: number, headers: Record<string,string>, body: string}>}
 */
export async function handleRelay(req, env, fetchImpl = fetch) {
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  const origin = req.headers.origin || '';
  const cors = corsHeaders(origin, allowed);

  if (req.method === 'OPTIONS') return cors ? { status: 204, headers: cors, body: '' } : json(403, { error: 'origin not allowed' });
  if (!cors) return json(403, { error: 'origin not allowed' });
  if (req.method !== 'POST') return json(405, { error: 'POST only' }, cors);
  if (!env.AF_S2S_TOKEN || !env.APP_ID) return json(500, { error: 'relay is not configured (AF_S2S_TOKEN / APP_ID)' }, cors);

  const kind = req.path === '/event' ? 'inapps' : req.path === '/visit' ? 'visits' : null;
  if (!kind) return json(404, { error: 'use POST /event or POST /visit' }, cors);
  if ((req.bodyText || '').length > MAX_BODY) return json(413, { error: 'body too large' }, cors);

  let body;
  try { body = JSON.parse(req.bodyText || ''); } catch { return json(400, { error: 'body must be JSON' }, cors); }
  if (body === null || typeof body !== 'object' || Array.isArray(body)) return json(400, { error: 'body must be a JSON object' }, cors);

  // Server-side enrichment: the browser cannot know its public IP, the relay can.
  // Loopback/private addresses (local dev) are skipped: they would only pollute attribution.
  if (req.clientIp && !body.ip && isPublicIp(req.clientIp)) body.ip = req.clientIp;

  const base = String(env.AF_BASE_URL || 'https://events.appsflyer.com').replace(/\/+$/, '');
  const url = `${base}/v2.0/s2s/${kind}/app/web/${encodeURIComponent(env.APP_ID)}`;
  try {
    const res = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.AF_S2S_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, headers: { 'Content-Type': res.headers.get('content-type') || 'application/json', ...cors }, body: text };
  } catch (err) {
    return json(502, { error: 'upstream request failed', detail: String((err && err.message) || err) }, cors);
  }
}
