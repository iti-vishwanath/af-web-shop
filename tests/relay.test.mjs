import test from 'node:test';
import assert from 'node:assert/strict';
import { handleRelay, MAX_BODY, isPublicIp } from '../relay/core.mjs';

const env = { AF_S2S_TOKEN: 'SECRET', APP_ID: 'website-shop.example', ALLOWED_ORIGINS: 'https://me.github.io' };
const req = (over = {}) => ({ method: 'POST', path: '/event', headers: { origin: 'https://me.github.io' }, bodyText: '{"event_name":"x"}', clientIp: '203.0.113.7', ...over });
const upstream = (status = 202, text = '{"ok":1}') => {
  const calls = [];
  const f = async (url, init) => { calls.push({ url, init }); return new Response(text, { status, headers: { 'content-type': 'application/json' } }); };
  f.calls = calls; return f;
};

test('forwards event to the inapps endpoint with the server-side token and client IP', async () => {
  const f = upstream();
  const r = await handleRelay(req(), env, f);
  assert.equal(r.status, 202);
  assert.equal(f.calls[0].url, 'https://events.appsflyer.com/v2.0/s2s/inapps/app/web/website-shop.example');
  assert.equal(f.calls[0].init.headers.Authorization, 'Bearer SECRET');
  assert.equal(JSON.parse(f.calls[0].init.body).ip, '203.0.113.7');
  assert.equal(r.headers['Access-Control-Allow-Origin'], 'https://me.github.io');
  assert.ok(!JSON.stringify(r).includes('SECRET'));
});

test('loopback and private client IPs are not injected', async () => {
  for (const ip of ['127.0.0.1', '::1', '10.1.2.3', '192.168.0.9', '172.20.0.1', 'fe80::1', 'fd12::1']) {
    const f = upstream();
    await handleRelay(req({ clientIp: ip }), env, f);
    assert.equal(JSON.parse(f.calls[0].init.body).ip, undefined, ip);
  }
  assert.equal(isPublicIp('8.8.8.8'), true);
  assert.equal(isPublicIp('2606:4700::1111'), true);
  assert.equal(isPublicIp('172.32.0.1'), true);
});

test('visit path and an explicit ip is not overwritten', async () => {
  const f = upstream();
  await handleRelay(req({ path: '/visit', bodyText: '{"ip":"203.0.113.1","event_url":"https://a/"}' }), env, f);
  assert.match(f.calls[0].url, /\/visits\/app\/web\//);
  assert.equal(JSON.parse(f.calls[0].init.body).ip, '203.0.113.1');
});

test('origin not on the allow-list is rejected before any upstream call', async () => {
  const f = upstream();
  for (const origin of ['https://evil.example', '']) {
    const r = await handleRelay(req({ headers: { origin } }), env, f);
    assert.equal(r.status, 403);
    assert.equal(r.headers['Access-Control-Allow-Origin'], undefined);
  }
  assert.equal(f.calls.length, 0);
});

test('OPTIONS preflight', async () => {
  const ok = await handleRelay(req({ method: 'OPTIONS' }), env, upstream());
  assert.equal(ok.status, 204); assert.match(ok.headers['Access-Control-Allow-Methods'], /POST/);
  assert.equal((await handleRelay(req({ method: 'OPTIONS', headers: { origin: 'https://x' } }), env, upstream())).status, 403);
});

test('wildcard origin is honoured for local experiments', async () => {
  const r = await handleRelay(req({ headers: { origin: 'http://localhost:8080' } }), { ...env, ALLOWED_ORIGINS: '*' }, upstream());
  assert.equal(r.status, 202); assert.equal(r.headers['Access-Control-Allow-Origin'], '*');
});

test('misconfiguration, bad method, bad path', async () => {
  assert.equal((await handleRelay(req(), { ...env, AF_S2S_TOKEN: '' }, upstream())).status, 500);
  assert.equal((await handleRelay(req(), { ...env, APP_ID: '' }, upstream())).status, 500);
  assert.equal((await handleRelay(req({ method: 'GET' }), env, upstream())).status, 405);
  assert.equal((await handleRelay(req({ path: '/other' }), env, upstream())).status, 404);
});

test('body validation: size, JSON, object', async () => {
  const f = upstream();
  assert.equal((await handleRelay(req({ bodyText: 'x'.repeat(MAX_BODY + 1) }), env, f)).status, 413);
  assert.equal((await handleRelay(req({ bodyText: '{nope' }), env, f)).status, 400);
  assert.equal((await handleRelay(req({ bodyText: '[1]' }), env, f)).status, 400);
  assert.equal((await handleRelay(req({ bodyText: 'null' }), env, f)).status, 400);
  assert.equal(f.calls.length, 0);
});

test('upstream status and failure are passed through', async () => {
  const r401 = await handleRelay(req(), env, upstream(401, '{"error":"bad token"}'));
  assert.equal(r401.status, 401); assert.match(r401.body, /bad token/);
  const r502 = await handleRelay(req(), env, async () => { throw new Error('dns'); });
  assert.equal(r502.status, 502); assert.match(r502.body, /dns/);
});

test('AF_BASE_URL override is respected and APP_ID is URL-encoded', async () => {
  const f = upstream();
  await handleRelay(req(), { ...env, AF_BASE_URL: 'https://example.test/', APP_ID: 'website-a b' }, f);
  assert.equal(f.calls[0].url, 'https://example.test/v2.0/s2s/inapps/app/web/website-a%20b');
});
