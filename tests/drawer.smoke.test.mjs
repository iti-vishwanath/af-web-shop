// Debug drawer on the fake DOM: switch mode, send an event from the Events tab, build/send raw S2S, privacy of the token.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boot } from '../js/app.js';
import { DEFAULTS, saveConfig, CONFIG_KEY } from '../js/config.js';
import { createMemoryStorage } from '../js/storage.js';
import { createEnv, createFetch, byTestId, click, settle } from './fakedom.mjs';

const data = (name) => readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8');

async function start(cfgPatch, url = 'https://shop.example/?debug=1') {
  const storage = createMemoryStorage();
  saveConfig(storage, { ...DEFAULTS, ...cfgPatch });
  // saveConfig never persists the token; seed it raw to simulate a token that is already present in memory/legacy storage.
  if (cfgPatch.s2sToken) storage.setItem(CONFIG_KEY, JSON.stringify({ ...DEFAULTS, ...cfgPatch }));
  const fetchImpl = createFetch(async (c) => (c.url.startsWith('data/') ? new Response(data(c.url.slice(5)), { status: 200 }) : new Response('{"ok":true}', { status: 202 })));
  const env = createEnv({ url, fetchImpl, storage });
  const app = await boot({ win: env.win, doc: env.doc });
  await settle();
  return { ...env, app, storage, fetchImpl, get posts() { return fetchImpl.calls.filter((c) => !c.url.startsWith('data/')); } };
}
const tab = async (e, name) => { click(byTestId(e.root, `af.tab.${name}`)); await settle(); };
const s2sCfg = { mode: 's2s', unifiedAppId: 'website-shop.example', relayUrl: 'https://relay.example', s2sRoute: 'relay' };

test('?debug=1 opens the drawer and shows the FAB', async () => {
  const e = await start({ mode: 'off' });
  assert.equal(byTestId(e.root, 'af.debug.drawer').hidden, false);
  assert.equal(byTestId(e.root, 'af.debug.fab').hidden, false);
});

test('Config tab: changing mode persists and asks for a reload', async () => {
  const e = await start({ mode: 'off' });
  const sel = byTestId(e.root, 'af.config.mode');
  sel.value = 's2s'; sel.dispatch('change');
  click(byTestId(e.root, 'af.config.save')); await settle();
  assert.equal(JSON.parse(e.storage.getItem(CONFIG_KEY)).mode, 's2s');
  assert.equal(byTestId(e.root, 'af.config.reload').hidden, false);
  assert.equal(e.app.getConfig().mode, 's2s');
});

test('Config tab: an invalid value is rejected and not persisted', async () => {
  const e = await start({ mode: 'off' });
  const n = byTestId(e.root, 'af.config.sessionMinutes');
  n.value = '-5'; n.dispatch('input');
  click(byTestId(e.root, 'af.config.save')); await settle();
  assert.equal(e.app.getConfig().sessionMinutes, DEFAULTS.sessionMinutes);
});

test('Events tab: manual send honours the override and returns a result', async () => {
  const e = await start({ ...s2sCfg });
  await tab(e, 'events');
  click(byTestId(e.root, 'af.events.send')); await settle(30);
  const evt = e.posts.find((c) => c.body?.event_name === 'af_purchase');
  assert.ok(evt, 'af_purchase reached the relay');
  assert.ok(evt.url.endsWith('/event'));
  assert.equal(evt.body.event_revenue, 49);
  assert.match(byTestId(e.root, 'af.events.result').textContent, /"status": 202/);
});

test('Events tab: malformed JSON is rejected without sending', async () => {
  const e = await start({ ...s2sCfg });
  await tab(e, 'events');
  byTestId(e.root, 'af.events.json').value = '{bad'; byTestId(e.root, 'af.events.json').dispatch('input');
  const before = e.posts.length;
  click(byTestId(e.root, 'af.events.send')); await settle();
  assert.match(byTestId(e.root, 'af.events.result').textContent, /Rejected/);
  assert.equal(e.posts.length, before);
});

test('S2S tab: build, inspect cURL (no auth header on relay), send raw', async () => {
  const e = await start({ ...s2sCfg });
  await tab(e, 's2s');
  click(byTestId(e.root, 's2s.event.build')); await settle();
  const body = JSON.parse(byTestId(e.root, 's2s.event.json').value);
  assert.equal(body.event_name, 'af_purchase');
  assert.ok(body.user_id.appsflyer_id);
  const curl = byTestId(e.root, 's2s.curl').textContent;
  assert.match(curl, /relay\.example\/event/);
  assert.ok(!curl.includes('Authorization'));
  click(byTestId(e.root, 's2s.event.send')); await settle(30);
  assert.match(byTestId(e.root, 's2s.result').textContent, /"status": 202/);
});

test('S2S tab on the direct route masks the token in cURL', async () => {
  const e = await start({ ...s2sCfg, s2sRoute: 'direct', s2sToken: 'SUPERSECRETTOKEN' });
  await tab(e, 's2s');
  click(byTestId(e.root, 's2s.event.build')); await settle();
  const curl = byTestId(e.root, 's2s.curl').textContent;
  assert.match(curl, /events\.appsflyer\.com\/v2\.0\/s2s\/inapps\/app\/web\/website-shop\.example/);
  assert.ok(!curl.includes('SUPERSECRETTOKEN'));
  assert.ok(!byTestId(e.root, 'af.log.output')?.textContent?.includes('SUPERSECRETTOKEN'));
});

test('Log tab never contains the S2S token, and Config JSON export masks it', async () => {
  const e = await start({ ...s2sCfg, s2sToken: 'SUPERSECRETTOKEN' });
  assert.ok(!e.app.log.text().includes('SUPERSECRETTOKEN'));
  assert.ok(!byTestId(e.root, 'af.config.json').value.includes('SUPERSECRETTOKEN'));
  await tab(e, 'log');
  assert.ok(!byTestId(e.root, 'af.log.output').textContent.includes('SUPERSECRETTOKEN'));
});

test('Identity tab: hashing an email stores a 64-hex value used in later S2S bodies', async () => {
  const e = await start({ ...s2sCfg });
  await tab(e, 'identity');
  const input = byTestId(e.root, 'af.identity.email');
  input.value = 'Test@Example.com';
  click(byTestId(e.root, 'af.identity.hash')); await settle(40);
  const shown = byTestId(e.root, 'af.identity.emailHash').textContent;
  assert.match(shown, /^[a-f0-9]{64}$/);
  assert.ok(!e.app.log.text().includes('Example.com'), 'clear email never logged');
  await tab(e, 'events');
  click(byTestId(e.root, 'af.events.send')); await settle(40);
  const evt = e.posts.find((c) => c.body?.event_name === 'af_purchase');
  assert.equal(evt.body.email_hashed, shown);
  assert.ok(!JSON.stringify(e.posts).toLowerCase().includes('test@example.com'));
});
