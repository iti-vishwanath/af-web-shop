// Runtime config for the web test shop. Persisted as one JSON string in localStorage.
// Same placeholder rule as the mobile harness: a value starting with REPLACE_ means "not available".

export const CONFIG_KEY = 'af_web_config_v1';
export const MODES = ['sdk', 's2s', 'both', 'off'];
export const S2S_ROUTES = ['relay', 'direct'];
export const VISIT_POLICIES = ['session', 'every-page', 'landing-only'];

// apply: 'live' = takes effect on Save; 'reload' = the Web SDK is loaded once per page, so reload.
export const SCHEMA = [
  { key: 'mode', type: 'enum', values: MODES, apply: 'reload', label: 'Measurement mode',
    help: 'sdk = browser pixel only, s2s = JS requests to AppsFlyer only (no pixel loaded), both = both, off = nothing sent.' },
  { key: 'webSdkId', type: 'string', apply: 'reload', label: 'Web SDK ID (Web Dev Key)',
    help: 'App Settings > SDK authentication > Web SDK ID.' },
  { key: 'measurementStatus', type: 'boolean', apply: 'reload', label: 'SDK measurementStatus on load',
    help: 'false = SDK loads but sends nothing until enableMeasurement() is called.' },
  { key: 'advancedVerification', type: 'boolean', apply: 'reload', label: 'Advanced SDK Verification loader',
    help: 'Uses manifestLoader.v1.js with an SRI hash. Adds ~250 ms.' },
  { key: 'unifiedAppId', type: 'string', apply: 'live', label: 'S2S app ID (unified_app_id)',
    help: 'Format website-<domain>, e.g. website-yourname.github.io. NOT the Web SDK ID UUID.' },
  { key: 's2sRoute', type: 'enum', values: S2S_ROUTES, apply: 'live', label: 'S2S route',
    help: 'relay = POST to your relay (holds the token). direct = browser calls events.appsflyer.com with the token below (CORS must allow it).' },
  { key: 'relayUrl', type: 'string', apply: 'live', label: 'Relay base URL',
    help: 'e.g. http://127.0.0.1:8787 or your Cloudflare Worker URL. Receives POST /event and /visit.' },
  { key: 's2sToken', type: 'string', apply: 'live', label: 'S2S API token (direct route only)',
    help: 'Optional. Kept in memory for this page load only and never saved. If empty, the page asks for it when a request needs it.' },
  { key: 's2sBaseUrl', type: 'string', apply: 'live', label: 'S2S base URL',
    help: 'Default https://events.appsflyer.com' },
  { key: 'visitPolicy', type: 'enum', values: VISIT_POLICIES, apply: 'live', label: 'S2S visit policy',
    help: 'session = send a visit when 30 min passed since the last activity; every-page = each route change; landing-only = first load only.' },
  { key: 'sessionMinutes', type: 'number', apply: 'live', label: 'Session inactivity (minutes)', help: 'Used by the session policy.' },
  { key: 'customerUserId', type: 'string', apply: 'live', label: 'Customer user ID (CUID)',
    help: 'No PII (no email or phone). Sent as user_id.customer_user_id and to the Web SDK.' },
  { key: 'dedupInBoth', type: 'boolean', apply: 'live', label: 'Send af_customer_event_id in both mode',
    help: 'Same id on the SDK and S2S copy of an event so AppsFlyer can deduplicate. UNVERIFIED for the SDK side.' },
  { key: 'ipOverride', type: 'string', apply: 'live', label: 'IP override (S2S)',
    help: 'Browsers cannot know their public IP. Leave empty (a relay fills it in) or paste a test IP.' },
  { key: 'currency', type: 'string', apply: 'live', label: 'Currency', help: 'ISO 4217, default USD.' },
  { key: 'debugEnabled', type: 'boolean', apply: 'live', label: 'Show debug button',
    help: 'You can always open the drawer with Ctrl+Shift+D, a three-finger tap, or ?debug=1.' },
];

export const DEFAULTS = Object.freeze({
  mode: 's2s',
  webSdkId: 'REPLACE_WITH_WEB_SDK_ID',
  measurementStatus: true,
  advancedVerification: false,
  unifiedAppId: 'REPLACE_WITH_WEBSITE_APP_ID',
  s2sRoute: 'direct',
  relayUrl: 'http://127.0.0.1:8787',
  s2sToken: 'REPLACE_WITH_S2S_TOKEN',
  s2sBaseUrl: 'https://events.appsflyer.com',
  visitPolicy: 'session',
  sessionMinutes: 30,
  customerUserId: '',
  dedupInBoth: true,
  ipOverride: '',
  currency: 'USD',
  debugEnabled: true,
});

export const isPlaceholder = (v) => typeof v === 'string' && v.startsWith('REPLACE_');

function coerce(def, value) {
  switch (def.type) {
    case 'boolean': return typeof value === 'boolean' ? { ok: true, value } : { ok: false };
    case 'number': return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? { ok: true, value } : { ok: false };
    case 'enum': return def.values.includes(value) ? { ok: true, value } : { ok: false };
    default: return typeof value === 'string' ? { ok: true, value: value.trim() } : { ok: false };
  }
}

/** Validate an arbitrary object against SCHEMA. Unknown keys are rejected so typos surface. */
export function validateConfig(obj) {
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'config must be a JSON object' };
  const out = {};
  const known = new Map(SCHEMA.map((d) => [d.key, d]));
  for (const [k, v] of Object.entries(obj)) {
    const def = known.get(k);
    if (!def) return { ok: false, error: `unknown key "${k}"` };
    const c = coerce(def, v);
    if (!c.ok) return { ok: false, error: `invalid value for "${k}"` };
    out[k] = c.value;
  }
  return { ok: true, config: out };
}

/** Parse pasted JSON (import). Merges over defaults. Invalid input never touches the stored config. */
export function parseImport(text) {
  let obj;
  try { obj = JSON.parse(text); } catch { return { ok: false, error: 'not valid JSON' }; }
  const v = validateConfig(obj);
  return v.ok ? { ok: true, config: { ...DEFAULTS, ...v.config } } : v;
}

export function loadConfig(storage) {
  try {
    const raw = storage && storage.getItem(CONFIG_KEY);
    if (!raw) return { ...DEFAULTS };
    const v = validateConfig(JSON.parse(raw));
    return v.ok ? { ...DEFAULTS, ...v.config } : { ...DEFAULTS };
  } catch {
    return { ...DEFAULTS };
  }
}

export function saveConfig(storage, cfg) {
  const v = validateConfig(cfg);
  if (!v.ok) return v;
  // The S2S token is never written to storage: it lives in memory for the current page load only.
  try { storage.setItem(CONFIG_KEY, JSON.stringify({ ...DEFAULTS, ...v.config, s2sToken: DEFAULTS.s2sToken })); } catch (e) {
    return { ok: false, error: 'storage unavailable' };
  }
  return { ok: true };
}

export function resetConfig(storage) {
  try { storage.removeItem(CONFIG_KEY); } catch { /* ignore */ }
  return { ...DEFAULTS };
}

/** Which fields changed need a page reload to take effect. */
export function reloadNeeded(before, after) {
  return SCHEMA.some((d) => d.apply === 'reload' && before[d.key] !== after[d.key]);
}

/** Can each transport run with this config? `reason` is shown in the UI and logged as CONFIG placeholder. */
export function readiness(cfg) {
  const sdk = { wanted: cfg.mode === 'sdk' || cfg.mode === 'both', ready: true, reason: '' };
  if (sdk.wanted && (!cfg.webSdkId || isPlaceholder(cfg.webSdkId))) {
    sdk.ready = false; sdk.reason = 'Web SDK ID is a placeholder';
  }
  const s2s = { wanted: cfg.mode === 's2s' || cfg.mode === 'both', ready: true, reason: '' };
  if (s2s.wanted) {
    if (!cfg.unifiedAppId || isPlaceholder(cfg.unifiedAppId)) { s2s.ready = false; s2s.reason = 'S2S app ID is a placeholder'; }
    else if (cfg.s2sRoute === 'relay' && !cfg.relayUrl) { s2s.ready = false; s2s.reason = 'relay URL is empty'; }
  }
  // Direct route without a token is still "ready": the page asks the person for the token when a request needs it.
  s2s.needsToken = s2s.wanted && cfg.s2sRoute === 'direct' && (!cfg.s2sToken || isPlaceholder(cfg.s2sToken));
  return { sdk, s2s };
}
