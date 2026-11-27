import test from 'node:test';
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { buildEventPayload, buildVisitPayload, buildUserId, buildEventValue, validateEventName, eventUrl, visitUrl, sha256Hex, toCurl, isHttpUrl } from '../js/payloads.js';
import { parseEventJson, fromPreset, events, cartTotals } from '../js/eventmap.js';

test('endpoints match the documented paths', () => {
  assert.equal(eventUrl('https://events.appsflyer.com/', 'website-www.example.com'), 'https://events.appsflyer.com/v2.0/s2s/inapps/app/web/website-www.example.com');
  assert.equal(visitUrl(undefined, 'website-www.example.com'), 'https://events.appsflyer.com/v2.0/s2s/visits/app/web/website-www.example.com');
});

test('event_name rules: 1-64 chars, none of @ = + -', () => {
  assert.equal(validateEventName('af_purchase'), '');
  assert.notEqual(validateEventName(''), '');
  assert.notEqual(validateEventName('a'.repeat(65)), '');
  for (const c of '@=+-') assert.notEqual(validateEventName(`bad${c}name`), '', c);
});

test('user_id needs customer_user_id or appsflyer_id', () => {
  assert.throws(() => buildUserId({}), /user_id/);
  assert.deepEqual(buildUserId({ appsflyerId: 'a' }), { appsflyer_id: 'a' });
  assert.deepEqual(buildUserId({ appsflyerId: 'a', customerUserId: 'c' }), { appsflyer_id: 'a', customer_user_id: 'c' });
  assert.throws(() => buildUserId({ customerUserId: 'x'.repeat(65) }), /1-64/);
});

test('af_* stays top-level in event_value, the rest moves to custom_parameters', () => {
  assert.deepEqual(buildEventValue({ af_content_id: 'SKU-001', af_quantity: 2, promo_code: 'SUMMER10' }), { af_content_id: 'SKU-001', af_quantity: 2, custom_parameters: { promo_code: 'SUMMER10' } });
  assert.deepEqual(buildEventValue({}), {});
});

test('event payload matches the documented example shape', () => {
  const p = buildEventPayload({
    name: 'af_purchase', revenue: 49.99, currency: 'USD', params: { af_content_id: 'SKU-001', af_quantity: 2, promo_code: 'SUMMER10' },
    userId: buildUserId({ customerUserId: 'c1' }), url: 'https://example.com/checkout/success', timestamp: 1712000000000, ip: '35.244.183.10',
    userAgent: 'Mozilla/5.0', eventId: '550e8400-e29b-41d4-a716-446655440000',
  });
  assert.deepEqual(p, {
    user_id: { customer_user_id: 'c1' }, event_name: 'af_purchase', event_revenue: 49.99, event_revenue_currency: 'USD',
    event_value: { af_content_id: 'SKU-001', af_quantity: 2, custom_parameters: { promo_code: 'SUMMER10' } },
    event_url: 'https://example.com/checkout/success', timestamp: 1712000000000, ip: '35.244.183.10', user_agent: 'Mozilla/5.0',
    af_customer_event_id: '550e8400-e29b-41d4-a716-446655440000',
  });
});

test('visit requires an http(s) event_url and omits event fields', () => {
  assert.throws(() => buildVisitPayload({ userId: { appsflyer_id: 'a' } }), /event_url/);
  assert.throws(() => buildVisitPayload({ userId: { appsflyer_id: 'a' }, url: 'ftp://x' }), /event_url/);
  const v = buildVisitPayload({ userId: { appsflyer_id: 'a' }, url: 'https://example.com/p', referrer: 'https://google.com/' });
  assert.deepEqual(v, { user_id: { appsflyer_id: 'a' }, event_url: 'https://example.com/p', http_referrer: 'https://google.com/' });
  assert.ok(isHttpUrl('http://localhost:8080/#/cart'));
});

test('hashed fields must be 64-hex SHA-256', async () => {
  const hx = await sha256Hex('  Test@Example.com ', webcrypto.subtle);
  assert.match(hx, /^[a-f0-9]{64}$/);
  assert.equal(hx, await sha256Hex('test@example.com', webcrypto.subtle)); // normalized
  const ok = buildVisitPayload({ userId: { appsflyer_id: 'a' }, url: 'https://e.com/', hashed: { email_hashed: hx } });
  assert.equal(ok.email_hashed, hx);
  assert.throws(() => buildVisitPayload({ userId: { appsflyer_id: 'a' }, url: 'https://e.com/', hashed: { email_hashed: 'abc' } }), /64-char/);
});

test('limits: ip 46, user_agent 1024, event id 256', () => {
  const base = { name: 'x', userId: { appsflyer_id: 'a' } };
  assert.throws(() => buildEventPayload({ ...base, ip: 'x'.repeat(47) }), /ip/);
  assert.throws(() => buildEventPayload({ ...base, userAgent: 'x'.repeat(1025) }), /user_agent/);
  assert.throws(() => buildEventPayload({ ...base, eventId: 'x'.repeat(257) }), /af_customer_event_id/);
});

test('curl masks the token unless revealed; relay curl has no auth header', () => {
  const body = { a: "it's" };
  const masked = toCurl({ url: 'https://x/y', token: 'SECRETTOKEN', body });
  assert.ok(!masked.includes('SECRETTOKEN'));
  assert.ok(masked.includes('Authorization: Bearer SECR'));
  assert.ok(toCurl({ url: 'https://x/y', token: 'SECRETTOKEN', body, reveal: true }).includes('SECRETTOKEN'));
  assert.ok(!toCurl({ url: 'https://x/y', body, auth: false }).includes('Authorization'));
  assert.ok(masked.includes(`'{"a":"it'\\''s"}'`)); // shell-quoted
});

test('event JSON parsing keeps types and rejects bad input', () => {
  const ok = parseEventJson('{"name":"af_purchase","revenue":9.5,"currency":"EUR","params":{"n":1,"b":true,"arr":[1,"a"]}}');
  assert.ok(ok.ok);
  assert.deepEqual(ok.event.params, { n: 1, b: true, arr: [1, 'a'] });
  for (const bad of ['{', '[]', '{}', '{"name":"x","params":[]}', '{"name":"x","revenue":"1"}', '{"name":"x","currency":5}']) assert.equal(parseEventJson(bad).ok, false, bad);
});

test('shop event builders produce numbers, not strings', () => {
  const lines = [{ product: { id: 'sku_1003', price: 49 }, qty: 1 }, { product: { id: 'sku_1008', price: 19.99 }, qty: 2 }];
  assert.deepEqual(cartTotals(lines), { quantity: 3, total: 88.98, ids: ['sku_1003', 'sku_1008'] });
  const p = events.purchase(lines, 'order_1', 'USD');
  assert.equal(p.name, 'af_purchase');
  assert.equal(p.revenue, 88.98);
  assert.equal(typeof p.params.af_revenue, 'number');
  assert.deepEqual(fromPreset({ name: 'af_purchase', params: { af_revenue: 98, af_currency: 'EUR' } }), { name: 'af_purchase', params: { af_revenue: 98, af_currency: 'EUR' }, revenue: 98, currency: 'EUR' });
});
