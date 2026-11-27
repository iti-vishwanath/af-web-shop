import test from 'node:test';
import assert from 'node:assert/strict';
import { createS2S, classifyError } from '../js/transports/s2s.js';
import { createLog } from '../js/log.js';
import { DEFAULTS } from '../js/config.js';
import { createFetch } from './fakedom.mjs';

const ctx = { event: { name: 'af_add_to_cart', params: { af_content_id: 'sku_1' } }, appsflyerId: 'afid-1', customerUserId: 'cuid-1', url: 'https://shop.example/#/cart', userAgent: 'UA', eventId: 'evt-1' };
const mk = (over, handler) => {
  const cfg = { ...DEFAULTS, unifiedAppId: 'website-shop.example', relayUrl: 'https://relay.example/', s2sToken: 'TOKEN123', ...over };
  const fetchImpl = createFetch(handler);
  const log = createLog(50);
  return { s2s: createS2S({ fetchImpl, getConfig: () => cfg, log, now: () => 1712000000000 }), fetchImpl, log };
};

test('relay route: posts to {relayUrl}/event with no Authorization header', async () => {
  const { s2s, fetchImpl } = mk({ s2sRoute: 'relay' });
  const r = await s2s.sendEvent(ctx);
  assert.equal(r.ok, true); assert.equal(r.status, 202); assert.equal(r.via, 'relay');
  const c = fetchImpl.calls[0];
  assert.equal(c.url, 'https://relay.example/event');
  assert.equal(c.init.headers.Authorization, undefined);
  assert.equal(c.body.event_name, 'af_add_to_cart');
  assert.deepEqual(c.body.user_id, { customer_user_id: 'cuid-1', appsflyer_id: 'afid-1' });
  assert.equal(c.body.timestamp, 1712000000000);
  assert.equal(c.body.af_customer_event_id, 'evt-1');
});

test('visit goes to /visit and needs event_url', async () => {
  const { s2s, fetchImpl } = mk({ s2sRoute: 'relay' });
  assert.equal((await s2s.sendVisit({ ...ctx, url: undefined })).error, 'invalid');
  assert.equal(fetchImpl.calls.length, 0);
  assert.equal((await s2s.sendVisit(ctx)).status, 202);
  assert.equal(fetchImpl.calls[0].url, 'https://relay.example/visit');
  assert.equal(fetchImpl.calls[0].body.event_name, undefined);
});

test('direct route: AppsFlyer URL with Bearer token', async () => {
  const { s2s, fetchImpl } = mk({ s2sRoute: 'direct' });
  await s2s.sendEvent(ctx); await s2s.sendVisit(ctx);
  assert.equal(fetchImpl.calls[0].url, 'https://events.appsflyer.com/v2.0/s2s/inapps/app/web/website-shop.example');
  assert.equal(fetchImpl.calls[1].url, 'https://events.appsflyer.com/v2.0/s2s/visits/app/web/website-shop.example');
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, 'Bearer TOKEN123');
});

test('direct route without a token asks for it, then sends with the entered token', async () => {
  const cfg = { ...DEFAULTS, unifiedAppId: 'website-shop.example', s2sRoute: 'direct' }; // token is the placeholder
  const fetchImpl = createFetch(); const log = createLog(50); let asked = 0;
  const s2s = createS2S({ fetchImpl, getConfig: () => cfg, log, now: () => 1712000000000, askToken: async () => { asked += 1; return 'TYPEDTOKEN'; } });
  const r = await s2s.sendEvent(ctx);
  assert.equal(asked, 1); assert.equal(r.ok, true);
  assert.equal(fetchImpl.calls[0].init.headers.Authorization, 'Bearer TYPEDTOKEN');
  assert.ok(!JSON.stringify(log.items).includes('TYPEDTOKEN'), 'token never reaches the log');
});

test('direct route: declined or empty token sends nothing', async () => {
  const cfg = { ...DEFAULTS, unifiedAppId: 'website-shop.example', s2sRoute: 'direct' };
  for (const askToken of [async () => null, async () => '', null]) {
    const fetchImpl = createFetch();
    const s2s = createS2S({ fetchImpl, getConfig: () => cfg, log: createLog(50), askToken });
    const r = await s2s.sendVisit(ctx);
    assert.equal(r.ok, false); assert.equal(r.error, 'no-token');
    assert.equal(fetchImpl.calls.length, 0);
  }
});

test('relay route never asks for a token', async () => {
  let asked = 0;
  const cfg = { ...DEFAULTS, unifiedAppId: 'website-shop.example', s2sRoute: 'relay' };
  const s2s = createS2S({ fetchImpl: createFetch(), getConfig: () => cfg, log: createLog(50), askToken: async () => { asked += 1; return 'x'; } });
  await s2s.sendEvent(ctx);
  assert.equal(asked, 0);
});

test('HTTP errors are surfaced with hints, not thrown', async () => {
  for (const status of [400, 401, 403, 415]) {
    const { s2s } = mk({ s2sRoute: 'direct' }, async () => new Response('{"error":"x"}', { status }));
    const r = await s2s.sendEvent(ctx);
    assert.equal(r.ok, false); assert.equal(r.status, status); assert.ok(r.hint);
  }
});

test('TypeError (CORS/network) is classified and logged', async () => {
  const { s2s, log } = mk({ s2sRoute: 'direct' }, async () => { throw new TypeError('Failed to fetch'); });
  const r = await s2s.sendEvent(ctx);
  assert.equal(r.ok, false); assert.equal(r.error, 'network-or-cors'); assert.match(r.hint, /CORS/);
  assert.ok(log.items.some((i) => i.kind === 'error' && /network-or-cors/.test(i.message)));
  assert.equal(classifyError(Object.assign(new Error('t'), { name: 'AbortError' })).kind, 'timeout');
  assert.equal(classifyError(new Error('boom')).kind, 'error');
});

test('CORS probe reports readable vs blocked', async () => {
  const ok = mk({}, async () => new Response('', { status: 401 }));
  assert.equal((await ok.s2s.probeCors()).ok, true);
  assert.match(ok.fetchImpl.calls[0].init.headers.Authorization, /cors-probe-invalid-token/); // never the real token
  const bad = mk({}, async () => { throw new TypeError('blocked'); });
  const r = await bad.s2s.probeCors();
  assert.equal(r.ok, false); assert.match(r.message, /relay/i);
});

test('ipOverride is used when the caller supplies no ip', () => {
  const { s2s } = mk({ ipOverride: '203.0.113.9' });
  assert.equal(s2s.buildEvent(ctx).ip, '203.0.113.9');
  assert.equal(s2s.buildEvent({ ...ctx, ip: '198.51.100.1' }).ip, '198.51.100.1');
});

test('sendRaw posts the hand-edited body unchanged', async () => {
  const { s2s, fetchImpl } = mk({ s2sRoute: 'relay' });
  await s2s.sendRaw('event', { custom: 'body' });
  assert.deepEqual(fetchImpl.calls[0].body, { custom: 'body' });
});
