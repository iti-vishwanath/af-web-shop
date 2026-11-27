import test from 'node:test';
import assert from 'node:assert/strict';
import { createAnalytics, ACTIVITY_KEY } from '../js/analytics.js';
import { createLog } from '../js/log.js';
import { createMemoryStorage } from '../js/storage.js';
import { DEFAULTS } from '../js/config.js';

const REAL = { webSdkId: 'real-websdk-id', unifiedAppId: 'website-shop.example' };

function rig(over = {}) {
  let cfg = { ...DEFAULTS, ...over };
  let t = 1_000_000; let n = 0;
  const order = []; const sdkCalls = []; const s2sCalls = []; const cuids = [];
  let releaseVisit; const visitGate = new Promise((r) => { releaseVisit = r; });
  const sdk = { event: (ev, id) => { order.push('sdk:' + ev.name); sdkCalls.push({ ev, id }); return { ok: true }; }, setCuid: (id) => cuids.push(id) };
  const s2s = {
    sendVisit: async (c) => { order.push('visit:start'); if (rig.gate) await visitGate; order.push('visit:end'); s2sCalls.push({ kind: 'visit', c }); return { ok: true, status: 202 }; },
    sendEvent: async (c) => { order.push('s2s:' + c.event.name); s2sCalls.push({ kind: 'event', c }); return { ok: true, status: 202 }; },
  };
  const storage = createMemoryStorage();
  const log = createLog(100);
  const a = createAnalytics({
    getConfig: () => cfg, patchConfig: (p) => { cfg = { ...cfg, ...p }; }, sdk, s2s,
    getAppsFlyerId: () => ({ id: 'afid', source: 'test' }), getHashed: () => ({}),
    pageContext: () => ({ url: 'https://shop.example/', referrer: '', userAgent: 'UA' }),
    storage, log, now: () => t, newId: () => `id-${++n}`,
  });
  return { a, order, sdkCalls, s2sCalls, cuids, log, storage, advance: (ms) => { t += ms; }, setCfg: (p) => { cfg = { ...cfg, ...p }; }, getCfg: () => cfg, releaseVisit };
}
const ev = { name: 'af_add_to_cart', params: { af_content_id: 'sku_1' } };
const msgs = (r) => r.log.items.map((i) => i.message).join('\n');

test('mode sdk: only the SDK is called, no dedup id', async () => {
  const r = rig({ ...REAL, mode: 'sdk' });
  await r.a.track(ev);
  assert.equal(r.sdkCalls.length, 1); assert.equal(r.s2sCalls.length, 0); assert.equal(r.sdkCalls[0].id, undefined);
});

test('mode s2s: only S2S is called', async () => {
  const r = rig({ ...REAL, mode: 's2s' });
  const out = await r.a.track(ev);
  assert.equal(r.sdkCalls.length, 0);
  assert.equal(r.s2sCalls.filter((c) => c.kind === 'event').length, 1);
  assert.equal(out.s2s.status, 202);
});

test('mode both: both fire and share one dedup id; dedup can be turned off', async () => {
  const r = rig({ ...REAL, mode: 'both', dedupInBoth: true });
  const out = await r.a.track(ev);
  const s2sEvt = r.s2sCalls.find((c) => c.kind === 'event');
  assert.equal(r.sdkCalls[0].id, out.eventId);
  assert.equal(s2sEvt.c.eventId, out.eventId);
  r.setCfg({ dedupInBoth: false });
  await r.a.track(ev);
  assert.equal(r.sdkCalls[1].id, undefined);
});

test('mode off: nothing is sent', async () => {
  const r = rig({ ...REAL, mode: 'off' });
  await r.a.track(ev); await r.a.pageView();
  assert.equal(r.sdkCalls.length + r.s2sCalls.length, 0);
  assert.match(msgs(r), /mode is off/);
});

test('placeholders skip a transport and log CONFIG placeholder', async () => {
  const r = rig({ mode: 'both' }); // both IDs are REPLACE_*
  await r.a.track(ev);
  assert.equal(r.sdkCalls.length + r.s2sCalls.length, 0);
  assert.match(msgs(r), /CONFIG placeholder: Web SDK event skipped/);
  assert.match(msgs(r), /CONFIG placeholder: S2S event skipped/);
  const half = rig({ ...REAL, unifiedAppId: DEFAULTS.unifiedAppId, mode: 'both' }); // SDK ready, S2S placeholder
  await half.a.track(ev);
  assert.equal(half.sdkCalls.length, 1); assert.equal(half.s2sCalls.length, 0);
});

test('manual override sends one transport regardless of mode', async () => {
  const r = rig({ ...REAL, mode: 'off' });
  await r.a.track(ev, { only: 's2s' });
  assert.equal(r.s2sCalls.filter((c) => c.kind === 'event').length, 1); assert.equal(r.sdkCalls.length, 0);
  await r.a.track(ev, { only: 'sdk' });
  assert.equal(r.sdkCalls.length, 1);
  assert.equal(r.sdkCalls[0].id, undefined);
});

test('S2S: the visit is sent first and the event waits for it', async () => {
  rig.gate = true;
  const r = rig({ ...REAL, mode: 's2s' });
  const pv = r.a.pageView();
  const tr = r.a.track(ev);
  await new Promise((x) => setTimeout(x, 10));
  assert.deepEqual(r.order, ['visit:start']); // event is held back
  r.releaseVisit(); await pv; await tr;
  rig.gate = false;
  assert.deepEqual(r.order, ['visit:start', 'visit:end', 's2s:af_add_to_cart']);
});

test('SDK mode does not send S2S visits (the SDK reports its own page load) but records activity', async () => {
  const r = rig({ ...REAL, mode: 'sdk' });
  assert.equal(await r.a.pageView(), null);
  assert.equal(r.s2sCalls.length, 0);
  assert.ok(Number(r.storage.getItem(ACTIVITY_KEY)) > 0);
});

test('session visit policy: one visit, then again after 30 min of inactivity', async () => {
  const r = rig({ ...REAL, mode: 's2s', visitPolicy: 'session' });
  await r.a.pageView(); await r.a.pageView();
  assert.equal(r.s2sCalls.filter((c) => c.kind === 'visit').length, 1);
  r.advance(31 * 60 * 1000);
  await r.a.pageView();
  assert.equal(r.s2sCalls.filter((c) => c.kind === 'visit').length, 2);
});

test('every-page and force policies', async () => {
  const r = rig({ ...REAL, mode: 's2s', visitPolicy: 'every-page' });
  await r.a.pageView(); await r.a.pageView();
  assert.equal(r.s2sCalls.filter((c) => c.kind === 'visit').length, 2);
  const sdkOnly = rig({ ...REAL, mode: 'sdk' });
  await sdkOnly.a.pageView(true); // drawer "send visit now"
  assert.equal(sdkOnly.s2sCalls.filter((c) => c.kind === 'visit').length, 1);
});

test('customer user id is persisted, forwarded to SDK and carried in S2S context', async () => {
  const r = rig({ ...REAL, mode: 'both' });
  r.a.setCustomerUserId('  user-7 ');
  assert.equal(r.getCfg().customerUserId, 'user-7');
  assert.deepEqual(r.cuids, ['user-7']);
  await r.a.track(ev);
  assert.equal(r.s2sCalls.find((c) => c.kind === 'event').c.customerUserId, 'user-7');
  const s2sOnly = rig({ ...REAL, mode: 's2s' });
  s2sOnly.a.setCustomerUserId('x');
  assert.deepEqual(s2sOnly.cuids, []); // no SDK in s2s mode
});
