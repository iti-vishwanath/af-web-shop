// End-to-end walk through boot() on a fake DOM: list -> product -> cart -> checkout -> success.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boot } from '../js/app.js';
import { DEFAULTS, saveConfig } from '../js/config.js';
import { createMemoryStorage } from '../js/storage.js';
import { createEnv, createFetch, byTestId, findAll, click, settle } from './fakedom.mjs';

const data = (name) => readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8');
const wire = (relay = []) => createFetch(async (c) => {
  if (c.url.startsWith('data/')) return new Response(data(c.url.slice(5)), { status: 200, headers: { 'content-type': 'application/json' } });
  relay.push(c);
  return new Response('{}', { status: 202 });
});

async function start(cfgPatch, { url } = {}) {
  const storage = createMemoryStorage();
  saveConfig(storage, { ...DEFAULTS, ...cfgPatch });
  const fetchImpl = wire();
  const env = createEnv({ url, fetchImpl, storage });
  const app = await boot({ win: env.win, doc: env.doc });
  await settle();
  return { ...env, app, fetchImpl, storage, get relay() { return fetchImpl.calls.filter((c) => !c.url.startsWith('data/')); } };
}
const go = async (env, hash) => { env.win.location.hash = hash; await settle(); };
const s2sCfg = { mode: 's2s', unifiedAppId: 'website-shop.example', relayUrl: 'https://relay.example', s2sRoute: 'relay' };

test('s2s mode: full purchase flow sends one visit then the events, and loads no AppsFlyer script', async () => {
  const e = await start(s2sCfg);
  assert.equal(findAll(e.head, (el) => el.tagName === 'SCRIPT').length, 0);
  assert.ok(byTestId(e.root, 'shop.list'), 'list rendered');
  await go(e, '#/product/sku_1003');
  click(byTestId(e.root, 'shop.addToCart')); await settle();
  await go(e, '#/cart');
  assert.ok(byTestId(e.root, 'shop.cartTotal'));
  await go(e, '#/checkout');
  assert.ok(byTestId(e.root, 'shop.pay'));
  findAll(e.root, (el) => el.tagName === 'FORM' && el.className === 'form')[0].dispatch('submit');
  await settle(30);
  assert.match(e.win.location.hash, /^#\/success\/order_/);
  assert.match(byTestId(e.root, 'shop.orderId').textContent, /^order_/);

  const calls = e.relay;
  assert.match(calls[0].url, /relay\.example\/visit$/);
  const names = calls.filter((c) => c.url.endsWith('/event')).map((c) => c.body.event_name);
  assert.deepEqual(names, ['af_list_view', 'af_content_view', 'af_add_to_cart', 'af_initiated_checkout', 'af_purchase']);
  assert.equal(calls.filter((c) => c.url.endsWith('/visit')).length, 1, 'session policy: one visit');
  const purchase = calls.at(-1).body;
  assert.equal(typeof purchase.event_revenue, 'number');
  assert.equal(purchase.event_revenue_currency, 'USD');
  assert.match(purchase.user_id.appsflyer_id, /\S/);
  assert.equal(e.fetchImpl.calls.some((c) => c.init?.headers?.Authorization), false, 'no token ever leaves the browser on the relay route');
});

test('off mode sends nothing', async () => {
  const e = await start({ mode: 'off' });
  await go(e, '#/product/sku_1003');
  assert.equal(e.relay.length, 0);
});

test('placeholder config: banner shown, no request, no script, shop still works', async () => {
  const e = await start({ mode: 'both' });
  const banner = byTestId(e.root, 'af.config.placeholderBanner');
  assert.equal(banner.hidden, false);
  assert.match(banner.textContent, /paused|placeholder/i);
  assert.equal(findAll(e.head, (el) => el.tagName === 'SCRIPT').length, 0);
  await go(e, '#/product/sku_1003');
  assert.equal(e.relay.length, 0);
  assert.ok(byTestId(e.root, 'shop.addToCart'));
  assert.ok(e.app.log.items.some((i) => /CONFIG placeholder/.test(i.message)));
});

test('sdk mode with a real id injects the loader script once', async () => {
  const e = await start({ mode: 'sdk', webSdkId: 'real-websdk-id' });
  const scripts = findAll(e.head, (el) => el.tagName === 'SCRIPT');
  assert.equal(scripts.length, 1);
  assert.match(scripts[0].src, /websdk\.appsflyersdk\.com\?st=pba&af_id=real-websdk-id/);
  assert.equal(e.relay.length, 0);
});

test('deep_link_value on the landing URL routes to the product and keeps the query string', async () => {
  const e = await start({ mode: 'off' }, { url: 'https://shop.example/?deep_link_value=sku_1003&pid=test' });
  assert.equal(e.win.location.hash, '#/product/sku_1003');
  assert.equal(e.win.location.search, '?deep_link_value=sku_1003&pid=test');
  assert.ok(byTestId(e.root, 'shop.addToCart'));
});

test('unknown deep link value stays on the list', async () => {
  const e = await start({ mode: 'off' }, { url: 'https://shop.example/?deep_link_value=sku_9999' });
  assert.ok(byTestId(e.root, 'shop.list'));
});

test('catalog load failure shows an actionable message instead of throwing', async () => {
  const env = createEnv({ fetchImpl: createFetch(async () => new Response('', { status: 404 })) });
  const app = await boot({ win: env.win, doc: env.doc });
  assert.equal(app, null);
  assert.match(env.root.textContent, /Serve this folder over http/);
});

test('login sets the CUID and it is carried on later S2S events', async () => {
  const e = await start(s2sCfg);
  await go(e, '#/login');
  const input = byTestId(e.root, 'shop.cuid'); input.value = 'test_user_1';
  const loginBtn = findAll(e.root, (el) => el.tagName === 'BUTTON' && el.textContent === 'Log in')[0];
  click(loginBtn); await settle(30);
  const login = e.relay.find((c) => c.body?.event_name === 'af_login');
  assert.equal(login.body.user_id.customer_user_id, 'test_user_1');
  assert.equal(e.app.getConfig().customerUserId, 'test_user_1');
});
