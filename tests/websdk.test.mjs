import test from 'node:test';
import assert from 'node:assert/strict';
import { sdkSrc, snippetState, loadWebSdk, eventArgs, sdkEvent, sdkSetCuid, setMeasurement, sdkState, SDK_ORIGIN, LOADER_INTEGRITY } from '../js/transports/websdk.js';
import { createLog } from '../js/log.js';
import { DEFAULTS } from '../js/config.js';
import { createEnv, findAll } from './fakedom.mjs';

const cfg = { ...DEFAULTS, webSdkId: 'abc-123' };

test('script URL and snippet state follow the documented snippet', () => {
  assert.equal(sdkSrc('abc-123'), `${SDK_ORIGIN}?st=pba&af_id=abc-123`);
  assert.deepEqual(snippetState(cfg), { id: { pba: { webAppId: 'abc-123' } }, plugins: {} });
  assert.equal(snippetState({ ...cfg, measurementStatus: false }).id.pba.measurementStatus, false);
  assert.equal('measurementStatus' in snippetState({ ...cfg, measurementStatus: true }).id.pba, false);
});

test('loadWebSdk installs the AF queue, injects one script and is idempotent', () => {
  const { win, doc, head } = createEnv();
  const log = createLog();
  assert.equal(loadWebSdk({ win, doc, cfg, log }).loaded, true);
  assert.equal(typeof win.AF, 'function');
  assert.deepEqual(win.AF.id, { pba: { webAppId: 'abc-123' } });
  assert.equal(findAll(head, (e) => e.tagName === 'SCRIPT').length, 1);
  assert.equal(loadWebSdk({ win, doc, cfg, log }).loaded, false);
  assert.equal(findAll(head, (e) => e.tagName === 'SCRIPT').length, 1);
  win.AF('pba', 'event', { x: 1 });
  assert.equal(win.AF.q.length, 1);
  assert.equal(win.AF.q[0][1], 'pba');
});

test('advanced verification uses the manifest loader with SRI and AF_LOADER_CONFIG', () => {
  const { win, doc, head } = createEnv();
  loadWebSdk({ win, doc, cfg: { ...cfg, advancedVerification: true }, log: createLog() });
  const s = findAll(head, (e) => e.tagName === 'SCRIPT')[0];
  assert.equal(s.src, `${SDK_ORIGIN}/manifestLoader.v1.js`);
  assert.equal(s.integrity, LOADER_INTEGRITY);
  assert.match(LOADER_INTEGRITY, /^sha384-/);
  assert.deepEqual(win.AF_LOADER_CONFIG, { baseUrl: SDK_ORIGIN, plugins: ['pba'] });
});

test('event call shape and dedup id', () => {
  assert.deepEqual(eventArgs({ name: 'af_purchase', revenue: 5, currency: 'USD', params: { af_order_id: 'o' } }), {
    eventType: 'EVENT', eventName: 'af_purchase', eventValue: { af_order_id: 'o' }, eventRevenue: 5, eventRevenueCurrency: 'USD',
  });
  assert.equal(eventArgs({ name: 'x', params: {} }, 'id-1').eventValue.af_customer_event_id, 'id-1');
  assert.equal('eventRevenue' in eventArgs({ name: 'x' }), false);
});

test('sdkEvent queues through AF() and reports a missing SDK', () => {
  const { win, doc } = createEnv(); const log = createLog();
  assert.equal(sdkEvent(win, { name: 'x' }, undefined, log).ok, false);
  assert.ok(log.items.some((i) => i.kind === 'error'));
  loadWebSdk({ win, doc, cfg, log });
  assert.equal(sdkEvent(win, { name: 'x', params: { a: 1 } }, undefined, log).ok, true);
  assert.equal(win.AF.q.at(-1)[2], 'event');
  assert.equal(sdkSetCuid(win, 7, log), true);
  assert.deepEqual(win.AF.q.at(-1).slice(1), ['pba', 'setCustomerUserId', '7']);
});

test('measurement toggles only when the SDK exposed the plugin', () => {
  const { win } = createEnv(); const log = createLog();
  assert.equal(setMeasurement(win, false, log), false);
  let called = '';
  win.AF_SDK = { PLUGINS: { PBA: { enableMeasurement() { called = 'on'; }, disableMeasurement() { called = 'off'; } } } };
  assert.equal(setMeasurement(win, false, log), true); assert.equal(called, 'off');
  assert.equal(setMeasurement(win, true, log), true); assert.equal(called, 'on');
});

test('sdkState reads cookie presence only', () => {
  const { win } = createEnv();
  assert.deepEqual(sdkState(win, 'a=1; afUserid=xyz; AF_SYNC=1').cookies, { afUserid: true, AF_SYNC: true, AF_DEFAULT_MEASUREMENT_STATUS: false });
  assert.equal(sdkState(win, '').requested, false);
});
