import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULTS, SCHEMA, CONFIG_KEY, loadConfig, saveConfig, resetConfig, parseImport, validateConfig, readiness, reloadNeeded, isPlaceholder } from '../js/config.js';
import { createMemoryStorage } from '../js/storage.js';

// Tests must not depend on the site defaults (the hosted build switches mode/route).
const BASE = { ...DEFAULTS, mode: 'sdk', s2sRoute: 'relay' };

test('defaults seed every schema key', () => {
  assert.deepEqual(Object.keys(DEFAULTS).sort(), SCHEMA.map((d) => d.key).sort());
  assert.equal(loadConfig(createMemoryStorage()).mode, DEFAULTS.mode);
});

test('the S2S token is never written to storage', () => {
  const s = createMemoryStorage();
  assert.ok(saveConfig(s, { ...DEFAULTS, s2sToken: 'SUPERSECRETTOKEN' }).ok);
  assert.ok(!s.getItem(CONFIG_KEY).includes('SUPERSECRETTOKEN'));
  assert.equal(loadConfig(s).s2sToken, DEFAULTS.s2sToken);
});

test('round-trip persists under af_web_config_v1', () => {
  const s = createMemoryStorage();
  assert.ok(saveConfig(s, { ...DEFAULTS, mode: 's2s', customerUserId: 'u1' }).ok);
  assert.ok(s.getItem(CONFIG_KEY));
  assert.equal(loadConfig(s).mode, 's2s');
  assert.equal(loadConfig(s).customerUserId, 'u1');
  assert.deepEqual(resetConfig(s), { ...DEFAULTS });
  assert.equal(s.getItem(CONFIG_KEY), null);
});

test('placeholder detection and readiness', () => {
  assert.ok(isPlaceholder('REPLACE_WITH_X'));
  assert.ok(!isPlaceholder('abc'));
  const sdkDefault = readiness(BASE);
  assert.equal(sdkDefault.sdk.ready, false);
  assert.match(sdkDefault.sdk.reason, /placeholder/);
  assert.equal(sdkDefault.s2s.wanted, false);
  assert.equal(readiness({ ...BASE, webSdkId: 'real-id' }).sdk.ready, true);
  const s2s = readiness({ ...BASE, mode: 's2s' });
  assert.equal(s2s.s2s.ready, false);
  assert.equal(readiness({ ...BASE, mode: 's2s', unifiedAppId: 'website-x.io' }).s2s.ready, true); // relay route, relay URL preset
  const direct = readiness({ ...BASE, mode: 's2s', unifiedAppId: 'website-x.io', s2sRoute: 'direct' }).s2s;
  assert.equal(direct.ready, true); assert.equal(direct.needsToken, true); // the page asks for the token when sending
  assert.equal(readiness({ ...BASE, mode: 's2s', unifiedAppId: 'website-x.io', s2sRoute: 'direct', s2sToken: 'abc' }).s2s.needsToken, false);
  assert.equal(readiness({ ...BASE, mode: 'off' }).sdk.wanted, false);
  const both = readiness({ ...BASE, mode: 'both' });
  assert.ok(both.sdk.wanted && both.s2s.wanted);
});

test('invalid imports are rejected and do not modify storage', () => {
  const s = createMemoryStorage();
  saveConfig(s, { ...DEFAULTS, mode: 'both' });
  const before = s.getItem(CONFIG_KEY);
  for (const bad of ['not json', '[]', '{"mode":"nope"}', '{"unknownKey":1}', '{"sessionMinutes":-1}', '{"measurementStatus":"yes"}']) {
    assert.equal(parseImport(bad).ok, false, bad);
  }
  assert.equal(s.getItem(CONFIG_KEY), before);
  assert.equal(parseImport('{"mode":"s2s"}').config.mode, 's2s');
});

test('corrupt stored JSON falls back to defaults', () => {
  const s = createMemoryStorage(); s.setItem(CONFIG_KEY, '{oops');
  assert.deepEqual(loadConfig(s), { ...DEFAULTS });
});

test('reloadNeeded only for reload-apply fields', () => {
  assert.equal(reloadNeeded(DEFAULTS, { ...DEFAULTS, mode: 'both' }), true);
  assert.equal(reloadNeeded(DEFAULTS, { ...DEFAULTS, customerUserId: 'x', relayUrl: 'http://a' }), false);
  assert.equal(validateConfig({ mode: 'sdk' }).ok, true);
});
