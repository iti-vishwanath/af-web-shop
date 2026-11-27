// Transport 2: plain JavaScript requests to AppsFlyer's S2S API for Web Performance Measurement.
// Two routes:
//   relay  -> POST {relayUrl}/event | /visit with the same JSON body. The relay (relay/) holds the token,
//             fills in the real client IP and forwards to events.appsflyer.com. Recommended.
//   direct -> POST https://events.appsflyer.com/v2.0/s2s/... with `Authorization: Bearer <token>` from the browser.
//             The token is visible to the user and the endpoint must allow CORS for this origin
//             (not documented, use the CORS probe in the drawer). For experiments only.

import { buildEventPayload, buildVisitPayload, buildUserId, eventUrl, visitUrl, describeStatus, DEFAULT_BASE } from '../payloads.js';

export function classifyError(err) {
  if (err && err.name === 'AbortError') return { kind: 'timeout', hint: 'Request timed out.' };
  if (err instanceof TypeError) {
    return { kind: 'network-or-cors', hint: 'The browser blocked the request or response (CORS), or the network/host is unreachable. For the direct route AppsFlyer must send Access-Control-Allow-* headers; otherwise use the relay route.' };
  }
  return { kind: 'error', hint: String((err && err.message) || err) };
}

/**
 * @param {{fetchImpl?: typeof fetch, getConfig: () => object, log: object, now?: () => number, timeoutMs?: number}} deps
 */
export function createS2S({ fetchImpl = globalThis.fetch && globalThis.fetch.bind(globalThis), getConfig, log, now = () => Date.now(), timeoutMs = 8000, askToken = null }) {
  const hasToken = (t) => !!t && !String(t).startsWith('REPLACE_');

  function route(kind, token) {
    const cfg = getConfig();
    if (cfg.s2sRoute === 'relay') {
      return { url: `${String(cfg.relayUrl).replace(/\/+$/, '')}/${kind === 'event' ? 'event' : 'visit'}`, headers: { 'Content-Type': 'application/json' }, via: 'relay' };
    }
    const url = (kind === 'event' ? eventUrl : visitUrl)(cfg.s2sBaseUrl || DEFAULT_BASE, cfg.unifiedAppId);
    return { url, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token ?? cfg.s2sToken}` }, via: 'direct' };
  }

  async function post(kind, body) {
    let token;
    if (getConfig().s2sRoute === 'direct') {
      token = getConfig().s2sToken;
      // Direct route: the token is never baked into the site. Ask the person for it (in-memory only) when needed.
      if (!hasToken(token) && askToken) token = await askToken();
      if (!hasToken(token)) {
        const hint = 'No S2S token entered, so nothing was sent to AppsFlyer. Open the debug drawer > Config to enter it.';
        log.add('s2s', `${kind.toUpperCase()} direct skipped: no token`);
        return { ok: false, status: 0, error: 'no-token', hint, ms: 0, via: 'direct', request: body };
      }
    }
    const r = route(kind, token);
    const started = now();
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctl ? setTimeout(() => ctl.abort(), timeoutMs) : null;
    try {
      const res = await fetchImpl(r.url, { method: 'POST', headers: r.headers, body: JSON.stringify(body), signal: ctl ? ctl.signal : undefined });
      let text = '';
      try { text = await res.text(); } catch { /* opaque or empty body */ }
      let parsed = text;
      try { parsed = text ? JSON.parse(text) : ''; } catch { /* keep text */ }
      const out = { ok: res.status === 202 || (res.status >= 200 && res.status < 300), status: res.status, body: parsed, ms: now() - started, via: r.via, url: r.url, request: body, hint: describeStatus(res.status) };
      log.add('s2s', `${kind.toUpperCase()} ${r.via} -> ${res.status} ${out.hint}`.trim(), { url: r.url, body: parsed, request: body });
      return out;
    } catch (err) {
      const c = classifyError(err);
      const out = { ok: false, status: 0, error: c.kind, hint: c.hint, ms: now() - started, via: r.via, url: r.url, request: body };
      log.add('error', `S2S ${kind} ${r.via} failed: ${c.kind}`, { hint: c.hint, url: r.url });
      return out;
    } finally { if (timer) clearTimeout(timer); }
  }

  /** ctx = {event, userId fields, url, referrer, userAgent, ip, eventId, hashed} */
  function buildEvent(ctx) {
    const cfg = getConfig();
    return buildEventPayload({
      name: ctx.event.name, revenue: ctx.event.revenue, currency: ctx.event.currency, params: ctx.event.params,
      userId: buildUserId({ customerUserId: ctx.customerUserId, appsflyerId: ctx.appsflyerId }),
      url: ctx.url, referrer: ctx.referrer, userAgent: ctx.userAgent, ip: ctx.ip || cfg.ipOverride || undefined,
      timestamp: ctx.timestamp ?? now(), eventId: ctx.eventId, hashed: ctx.hashed,
    });
  }

  function buildVisit(ctx) {
    const cfg = getConfig();
    return buildVisitPayload({
      userId: buildUserId({ customerUserId: ctx.customerUserId, appsflyerId: ctx.appsflyerId }),
      url: ctx.url, referrer: ctx.referrer, userAgent: ctx.userAgent, ip: ctx.ip || cfg.ipOverride || undefined,
      timestamp: ctx.timestamp ?? now(), eventId: ctx.eventId, params: ctx.params, hashed: ctx.hashed,
    });
  }

  return {
    route,
    buildEvent,
    buildVisit,
    async sendEvent(ctx) { let b; try { b = buildEvent(ctx); } catch (e) { log.add('error', `S2S event invalid: ${e.message}`); return { ok: false, status: 0, error: 'invalid', hint: e.message }; } return post('event', b); },
    async sendVisit(ctx) { let b; try { b = buildVisit(ctx); } catch (e) { log.add('error', `S2S visit invalid: ${e.message}`); return { ok: false, status: 0, error: 'invalid', hint: e.message }; } return post('visit', b); },
    /** Send a hand-edited body as is (drawer "raw" box). */
    sendRaw(kind, body) { return post(kind, body); },
    /**
     * CORS probe for the direct route: sends a POST with an intentionally invalid token and an empty user.
     * Expected when CORS is allowed: 400/401 is readable. A TypeError means the browser blocked it.
     */
    async probeCors() {
      const cfg = getConfig();
      const url = eventUrl(cfg.s2sBaseUrl || DEFAULT_BASE, cfg.unifiedAppId || 'website-cors-probe.invalid');
      const started = now();
      try {
        const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer cors-probe-invalid-token' }, body: '{}' });
        const msg = `CORS probe: browser could read the response (${res.status}). Direct route is possible from this origin.`;
        log.add('s2s', msg, { url });
        return { ok: true, status: res.status, ms: now() - started, message: msg };
      } catch (err) {
        const c = classifyError(err);
        const msg = `CORS probe failed (${c.kind}). Use the relay route. ${c.hint}`;
        log.add('error', msg, { url });
        return { ok: false, status: 0, ms: now() - started, message: msg };
      }
    },
  };
}
