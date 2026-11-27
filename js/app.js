// Composition root: wires config, transports, analytics, shop views and the debug drawer.
// The shop views (ui/shop.js) never import AppsFlyer code; they only call ctx.track()/ctx.setCuid().

import { DEFAULTS, loadConfig, saveConfig, resetConfig, readiness, validateConfig } from './config.js';
import { createLog } from './log.js';
import { pickStorage } from './storage.js';
import { createCart } from './cart.js';
import { resolveAppsFlyerId, clearIdentity, uuid } from './identity.js';
import { parseHash, resolveDeepLinkValue, parseQuery, landingParams } from './routing.js';
import { loadWebSdk, sdkEvent, sdkSetCuid, setMeasurement, sdkState, observeSdkNetwork } from './transports/websdk.js';
import { createS2S } from './transports/s2s.js';
import { createAnalytics } from './analytics.js';
import { createH, clear } from './ui/dom.js';
import { renderList, renderProduct, renderCart, renderCheckout, renderSuccess, renderLogin } from './ui/shop.js';
import { createDrawer, bindTriggers } from './ui/drawer.js';

async function loadJson(win, path) {
  const res = await win.fetch(path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.json();
}

export async function boot({ win = window, doc = document } = {}) {
  const h = createH(doc);
  const log = createLog(500);
  const storage = pickStorage(win);
  let cfg = loadConfig(storage);
  // S2S token: memory only. Never written to storage, never logged. `tokenDeclined` stops re-prompting after Cancel
  // until the person enters a token in the drawer.
  let sessionToken = '';
  let tokenDeclined = false;
  let pendingToken = null;
  const getConfig = () => (sessionToken ? { ...cfg, s2sToken: sessionToken } : cfg);
  const saveFull = (full) => {
    const v = validateConfig(full);
    if (!v.ok) return v;
    if (typeof v.config.s2sToken === 'string' && !v.config.s2sToken.startsWith('REPLACE_')) {
      sessionToken = v.config.s2sToken; // empty string clears it
      if (sessionToken) tokenDeclined = false;
    }
    const r = saveConfig(storage, { ...DEFAULTS, ...v.config });
    if (r.ok) { cfg = loadConfig(storage); log.add('config', 'config saved', { ...cfg, s2sToken: sessionToken ? '(set, memory only)' : cfg.s2sToken }); }
    return r;
  };
  const patchConfig = (patch) => saveFull({ ...cfg, ...patch });

  const root = doc.getElementById('app');
  let catalog; let presets = [];
  try {
    const [c, e] = await Promise.all([loadJson(win, 'data/catalog.json'), loadJson(win, 'data/events.json')]);
    catalog = { products: c.products, currency: cfg.currency || c.currency };
    presets = e.standardEvents || [];
  } catch (err) {
    root.appendChild(h('p', { class: 'banner warn' }, `Could not load catalog data (${err.message}). Serve this folder over http(s); file:// does not work with ES modules.`));
    return null;
  }

  // ---- transports ----
  let hashed = {};
  const query = parseQuery(win.location.search);
  const sdkFacade = { event: (ev, id) => sdkEvent(win, ev, id, log), setCuid: (id) => sdkSetCuid(win, id, log) };
  // In-page token prompt (not window.prompt: it cannot mask input). One dialog at a time; visit and event share it.
  function askToken() {
    if (tokenDeclined) return Promise.resolve(null);
    if (pendingToken) return pendingToken;
    pendingToken = new Promise((resolve) => {
      const input = h('input', { type: 'password', autocomplete: 'off', spellcheck: 'false', 'data-testid': 'af.token.input', 'aria-label': 'S2S API token' });
      const close = (value) => { overlay.remove(); pendingToken = null; resolve(value); };
      const submit = () => {
        const v = input.value.trim();
        if (!v) { input.focus(); return; }
        sessionToken = v; tokenDeclined = false;
        log.add('config', 'S2S token entered (memory only)');
        close(v);
      };
      const overlay = h('div', { class: 'tokmodal', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tokmodal-title', 'data-testid': 'af.token.dialog' },
        h('div', { class: 'tokmodal-card' },
          h('h2', { id: 'tokmodal-title' }, 'S2S token needed'),
          h('p', { class: 'muted' }, 'This page is about to send a request to AppsFlyer. Enter your S2S API token to continue. It is kept in this tab’s memory only: never saved, never sent anywhere except AppsFlyer, and gone when you reload.'),
          input,
          h('div', { class: 'row' },
            h('button', { class: 'btn primary', 'data-testid': 'af.token.send', onClick: submit }, 'Use token'),
            h('button', { class: 'btn ghost', 'data-testid': 'af.token.cancel', onClick: () => { tokenDeclined = true; log.add('config', 'S2S token declined: requests to AppsFlyer are skipped until a token is entered in the drawer'); close(null); } }, 'Skip sending'))));
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
      doc.getElementById('app').appendChild(overlay);
      input.focus();
    });
    return pendingToken;
  }
  const s2s = createS2S({ getConfig, log, fetchImpl: (...a) => win.fetch(...a), askToken });
  const getIdentity = () => resolveAppsFlyerId({ doc, storage });
  const pageContext = () => ({ url: win.location.href, referrer: doc.referrer || '', userAgent: win.navigator.userAgent });
  const analytics = createAnalytics({
    getConfig, patchConfig, sdk: sdkFacade, s2s, getAppsFlyerId: getIdentity, getHashed: () => hashed,
    pageContext, storage, log, now: () => Date.now(), newId: () => uuid(),
  });

  // Startup: the Web SDK is loaded once per page load, only when the mode needs it.
  const startReadiness = readiness(cfg);
  log.add('config', `mode=${cfg.mode} route=${cfg.s2sRoute}`, { sdk: startReadiness.sdk, s2s: startReadiness.s2s });
  if (startReadiness.sdk.wanted) {
    if (startReadiness.sdk.ready) {
      loadWebSdk({ win, doc, cfg, log });
      observeSdkNetwork(win, log);
      if (cfg.customerUserId) sdkSetCuid(win, cfg.customerUserId, log);
    } else log.add('config', `CONFIG placeholder: Web SDK not loaded (${startReadiness.sdk.reason})`);
  }
  if (startReadiness.s2s.wanted && !startReadiness.s2s.ready) log.add('config', `CONFIG placeholder: S2S disabled (${startReadiness.s2s.reason})`);

  // ---- UI shell ----
  const main = h('main', { id: 'main', tabindex: '-1' });
  const banner = h('div', { 'data-testid': 'af.config.placeholderBanner', class: 'banner warn', hidden: true });
  banner.hidden = true;
  const modeBadge = h('button', { class: 'badge', 'data-testid': 'af.mode.badge', title: 'Open config', onClick: () => drawer.open('Config') }, '');
  const cartLink = h('a', { href: '#/cart', 'data-testid': 'shop.cartLink' }, 'Cart');
  const header = h('header', { class: 'top' },
    h('a', { href: '#/', class: 'brand' }, 'AF Web Shop'),
    h('nav', {}, h('a', { href: '#/' }, 'Shop'), cartLink, h('a', { href: '#/login' }, 'Login')), modeBadge);
  const cart = createCart(storage);

  const refreshChrome = () => {
    const r = readiness(cfg);
    modeBadge.textContent = `Mode: ${cfg.mode}${cfg.mode === 's2s' || cfg.mode === 'both' ? ` (${cfg.s2sRoute})` : ''}`;
    const problems = [r.sdk, r.s2s].filter((x) => x.wanted && !x.ready).map((x) => x.reason);
    banner.hidden = problems.length === 0;
    banner.textContent = problems.length ? `Measurement is paused for a transport: ${problems.join('; ')}. Open the debug drawer > Config and fill in the real values.` : '';
    cartLink.textContent = `Cart (${cart.count()})`;
  };

  const drawer = createDrawer({
    h, doc, win, getConfig, saveConfig: saveFull,
    resetConfig: () => { cfg = resetConfig(storage); log.add('config', 'config reset to defaults'); },
    log, analytics, s2s, presets, getIdentity, clearIdentity: () => clearIdentity({ doc, storage }),
    sdkState: () => sdkState(win, doc.cookie), setMeasurement: (on) => setMeasurement(win, on, log),
    setHashed: (o) => { hashed = o; log.add('config', `hashed PII fields: ${Object.keys(o).join(', ') || 'none'}`); }, getHashed: () => hashed,
    pageContext, landing: () => landingParams(query), onConfigChanged: () => { refreshChrome(); },
  });

  // ---- routing ----
  const ctx = {
    h, catalog, cart, now: () => Date.now(), cuid: () => cfg.customerUserId,
    track: (ev) => analytics.track(ev), setCuid: (id) => analytics.setCustomerUserId(id),
    navigate: (hash) => { win.location.hash = hash; }, rerender: () => render(),
  };
  const views = {
    list: (r) => renderList(ctx, r.q), product: (r) => renderProduct(ctx, r.id), cart: () => renderCart(ctx), checkout: () => renderCheckout(ctx),
    success: (r) => renderSuccess(ctx, r.orderId), login: () => renderLogin(ctx),
    notfound: () => h('section', {}, h('h1', {}, 'Not found'), h('a', { href: '#/' }, 'Back to products')),
  };
  function render() {
    const route = parseHash(win.location.hash);
    clear(main);
    main.appendChild(views[route.name](route));
    log.add('nav', `route ${route.name}${route.id ? '/' + route.id : ''}`);
    refreshChrome();
  }

  // Deep link (OneLink-style fallback): ?deep_link_value=sku_1003 on the landing URL. The query string is NOT
  // removed, because the Web SDK / S2S visit need it for attribution. Only applied when no route is chosen yet.
  const dlv = query.deep_link_value;
  if (dlv !== undefined) {
    const target = resolveDeepLinkValue(dlv, catalog.products.map((p) => p.id));
    log.add('nav', `deep_link_value=${dlv} -> ${target || 'no route'}`, landingParams(query));
    if (target && target !== 'debug' && (!win.location.hash || win.location.hash === '#/')) {
      win.history.replaceState(null, '', `${win.location.pathname}${win.location.search}${target}`);
    }
    if (target === 'debug') setTimeout(() => drawer.open(), 0);
  }

  root.append(banner, header, main, h('footer', { class: 'foot muted' }, 'Test shop for AppsFlyer Web SDK and S2S measurement. Nothing is sold.'), drawer.fab, drawer.root);
  drawer.setFabVisible(cfg.debugEnabled || query.debug === '1');
  bindTriggers(win, doc, drawer);
  cart.subscribe(refreshChrome);
  win.addEventListener('hashchange', () => { analytics.pageView(); render(); });

  analytics.pageView(); // visit first (S2S), then the first view's events wait for it
  render();
  if (query.debug === '1') drawer.open();
  return { log, analytics, drawer, getConfig, cart };
}
