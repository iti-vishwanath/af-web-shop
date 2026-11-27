import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseHash, hashFor, resolveDeepLinkValue, parseQuery, expandTemplate, landingParams } from '../js/routing.js';
import { shouldSendVisit } from '../js/visits.js';

const vectors = JSON.parse(readFileSync(new URL('../data/routing-vectors.json', import.meta.url), 'utf8'));
const catalog = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url), 'utf8'));
const skus = catalog.products.map((p) => p.id);

// The shared contract speaks "detail/<sku>" (mobile); the web router calls that screen "product/<sku>".
const toWeb = (r) => (r === null ? null : r === 'list' ? '#/' : r === 'debug' ? 'debug' : r.startsWith('detail/') ? `#/product/${r.slice(7)}` : `#/${r}`);

test('deep_link_value routing matches the shared vectors', () => {
  for (const v of vectors.vectors) assert.equal(resolveDeepLinkValue(v.deep_link_value, skus), toWeb(v.route), JSON.stringify(v));
});

test('URL query parsing matches the shared vectors', () => {
  for (const v of vectors.urlParsing) assert.deepEqual(parseQuery(new URL(v.url).search), v.query, v.url);
});

test('template expansion matches the shared vectors', () => {
  for (const v of vectors.templateExpansion) assert.equal(expandTemplate(v.template, v.vars), v.result);
  assert.equal(expandTemplate('{missing}', {}), '{missing}');
});

test('hash router', () => {
  assert.deepEqual(parseHash(''), { name: 'list', q: '' });
  assert.deepEqual(parseHash('#/'), { name: 'list', q: '' });
  assert.deepEqual(parseHash('#/?q=blue%20shirt'), { name: 'list', q: 'blue shirt' });
  assert.deepEqual(parseHash('#/product/sku_1003'), { name: 'product', id: 'sku_1003' });
  assert.deepEqual(parseHash('#/product/a%20b'), { name: 'product', id: 'a b' });
  assert.deepEqual(parseHash('#/product/%E0%A4%A'), { name: 'product', id: '%E0%A4%A' }); // bad escape does not throw
  assert.deepEqual(parseHash('#/cart'), { name: 'cart' });
  assert.deepEqual(parseHash('#/checkout'), { name: 'checkout' });
  assert.deepEqual(parseHash('#/success/order_1'), { name: 'success', orderId: 'order_1' });
  assert.deepEqual(parseHash('#/login'), { name: 'login' });
  assert.deepEqual(parseHash('#/nope'), { name: 'notfound' });
  for (const r of [{ name: 'list', q: 'x y' }, { name: 'product', id: 'sku_1' }, { name: 'cart' }, { name: 'success', orderId: 'o1' }]) {
    assert.deepEqual(parseHash(hashFor(r)), { ...r, ...(r.name === 'list' ? {} : {}) });
  }
});

test('landing params keep attribution keys only', () => {
  assert.deepEqual(landingParams({ pid: 'p', c: 'camp', gclid: 'g', random: 'x', deep_link_value: 'cart' }), { pid: 'p', c: 'camp', gclid: 'g', deep_link_value: 'cart' });
});

test('visit policies', () => {
  const now = 10_000_000; const min = 60_000;
  assert.equal(shouldSendVisit({ policy: 'every-page', lastActivityAt: now, now }), true);
  assert.equal(shouldSendVisit({ policy: 'landing-only', now, sentThisLoad: false }), true);
  assert.equal(shouldSendVisit({ policy: 'landing-only', now, sentThisLoad: true }), false);
  assert.equal(shouldSendVisit({ policy: 'session', lastActivityAt: 0, now }), true);
  assert.equal(shouldSendVisit({ policy: 'session', lastActivityAt: now - 29 * min, now }), false);
  assert.equal(shouldSendVisit({ policy: 'session', lastActivityAt: now - 30 * min, now }), true);
  assert.equal(shouldSendVisit({ policy: 'session', lastActivityAt: now - 5 * min, now, sessionMinutes: 5 }), true);
});
