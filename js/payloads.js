// Pure builders/validators for the AppsFlyer Web Performance Measurement S2S API.
// Spec (support.appsflyer.com "Server-to-Server (S2S) API for Web Performance Measurement"):
//   POST {base}/v2.0/s2s/inapps/app/web/{appId}   event   (event_name required)
//   POST {base}/v2.0/s2s/visits/app/web/{appId}   visit   (event_url required)
//   Authorization: Bearer {s2s-token}   Content-Type: application/json   -> 202 Accepted

export const DEFAULT_BASE = 'https://events.appsflyer.com';
const HEX64 = /^[a-fA-F0-9]{64}$/;
const BAD_NAME_CHARS = /[@=+-]/;

export const eventUrl = (base, appId) => `${trimSlash(base || DEFAULT_BASE)}/v2.0/s2s/inapps/app/web/${encodeURIComponent(appId)}`;
export const visitUrl = (base, appId) => `${trimSlash(base || DEFAULT_BASE)}/v2.0/s2s/visits/app/web/${encodeURIComponent(appId)}`;
const trimSlash = (s) => String(s).replace(/\/+$/, '');

export function validateEventName(name) {
  if (typeof name !== 'string' || name.length < 1 || name.length > 64) return 'event_name must be 1-64 characters';
  if (BAD_NAME_CHARS.test(name)) return 'event_name cannot contain @ = + -';
  return '';
}

export function isHttpUrl(u) {
  if (typeof u !== 'string' || u.length > 4096) return false;
  try { const p = new URL(u); return p.protocol === 'http:' || p.protocol === 'https:'; } catch { return false; }
}

/** user_id needs at least one of customer_user_id (1-64) / appsflyer_id (>=1). */
export function buildUserId({ customerUserId, appsflyerId } = {}) {
  const u = {};
  if (appsflyerId) u.appsflyer_id = String(appsflyerId);
  if (customerUserId) {
    const c = String(customerUserId);
    if (c.length > 64) throw new Error('customer_user_id must be 1-64 characters');
    u.customer_user_id = c;
  }
  if (!u.appsflyer_id && !u.customer_user_id) throw new Error('user_id needs customer_user_id or appsflyer_id');
  return u;
}

/**
 * af_* keys stay at the top level of event_value, everything else goes under custom_parameters
 * (matches the documented example: af_content_id/af_quantity top-level, promo_code in custom_parameters).
 */
export function buildEventValue(params = {}) {
  const top = {}; const custom = {};
  for (const [k, v] of Object.entries(params)) (k.startsWith('af_') ? top : custom)[k] = v;
  if (Object.keys(custom).length) top.custom_parameters = custom;
  return top;
}

function common(ctx, body) {
  if (ctx.timestamp !== undefined) body.timestamp = ctx.timestamp;
  if (ctx.ip) { if (String(ctx.ip).length > 46) throw new Error('ip max 46 characters'); body.ip = ctx.ip; }
  if (ctx.userAgent) { if (ctx.userAgent.length > 1024) throw new Error('user_agent max 1024 characters'); body.user_agent = ctx.userAgent; }
  if (ctx.referrer) body.http_referrer = ctx.referrer;
  if (ctx.eventId) { if (ctx.eventId.length > 256) throw new Error('af_customer_event_id max 256 characters'); body.af_customer_event_id = ctx.eventId; }
  for (const k of ['email_hashed', 'phone_number_hashed', 'phone_number_e164_hashed', 'first_name_hashed', 'last_name_hashed']) {
    const v = ctx.hashed && ctx.hashed[k];
    if (v) { if (!HEX64.test(v)) throw new Error(`${k} must be a 64-char hex SHA-256`); body[k] = v; }
  }
  return body;
}

/** ctx: {name, revenue?, currency?, params?, userId, url?, timestamp?, ip?, userAgent?, referrer?, eventId?, hashed?} */
export function buildEventPayload(ctx) {
  const nameErr = validateEventName(ctx.name);
  if (nameErr) throw new Error(nameErr);
  const body = { user_id: ctx.userId, event_name: ctx.name };
  if (typeof ctx.revenue === 'number') body.event_revenue = ctx.revenue;
  if (ctx.currency) body.event_revenue_currency = ctx.currency;
  const ev = buildEventValue(ctx.params);
  if (Object.keys(ev).length) body.event_value = ev;
  if (ctx.url) { if (!isHttpUrl(ctx.url)) throw new Error('event_url must be a valid http(s) URL (max 4096)'); body.event_url = ctx.url; }
  return common(ctx, body);
}

/** ctx: {userId, url (required), timestamp?, ip?, userAgent?, referrer?, eventId?, params?, hashed?} */
export function buildVisitPayload(ctx) {
  if (!isHttpUrl(ctx.url)) throw new Error('event_url is required on visits and must be a valid http(s) URL');
  const body = { user_id: ctx.userId, event_url: ctx.url };
  const ev = buildEventValue(ctx.params);
  if (Object.keys(ev).length) body.event_value = ev;
  return common(ctx, body);
}

/** SHA-256 of normalized (trimmed, lowercased) text as lowercase hex. */
export async function sha256Hex(text, subtle = globalThis.crypto && globalThis.crypto.subtle) {
  if (!subtle) throw new Error('crypto.subtle unavailable (needs https or localhost)');
  const data = new TextEncoder().encode(String(text).trim().toLowerCase());
  const buf = await subtle.digest('SHA-256', data);
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const shq = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

/**
 * Copy-paste curl. The token is masked unless reveal=true; with no token the shell variable $AF_S2S_TOKEN is used.
 * auth=false omits the Authorization header (relay route: the relay holds the token).
 */
export function toCurl({ url, token, body, reveal = false, auth = true }) {
  const t = token ? (reveal ? token : `${String(token).slice(0, 4)}…(hidden)`) : '$AF_S2S_TOKEN';
  const lines = [`curl -i -X POST ${shq(url)}`];
  if (auth) lines.push(`  -H ${shq('Authorization: Bearer ' + t)}`);
  lines.push(`  -H 'Content-Type: application/json'`, `  -d ${shq(JSON.stringify(body))}`);
  return lines.join(' \\\n');
}

export const describeStatus = (status) => ({
  202: 'Accepted',
  400: 'Bad request: invalid or missing fields',
  401: 'Unauthorized: app does not exist (check unified_app_id, not the Web SDK ID) or the token is invalid',
  403: 'Forbidden: app traffic is blocked',
  415: 'Unsupported media type: Content-Type must be application/json',
}[status] || '');
