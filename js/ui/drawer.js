// Debug drawer / inspector (the web counterpart of the mobile harness drawer).
// Open with: floating button, Ctrl+Shift+D, three-finger tap, or ?debug=1.
// data-testid values follow the mobile convention af.<section>.<name> so UI automation can target them.

import { SCHEMA, isPlaceholder, parseImport, readiness, reloadNeeded } from '../config.js';
import { parseEventJson, fromPreset } from '../eventmap.js';
import { toCurl, sha256Hex } from '../payloads.js';
import { safeJson } from '../log.js';
import { clear } from './dom.js';

const TABS = ['Config', 'Events', 'S2S', 'Log', 'Identity'];

/**
 * @param {object} d  deps: h, doc, win, getConfig, saveConfig(full)->{ok,error}, resetConfig, log, analytics, s2s,
 *   presets[], getIdentity(), clearIdentity(), sdkState(), setMeasurement(bool), setHashed(obj), getHashed(), landing()
 */
export function createDrawer(d) {
  const { h, doc } = d;
  const state = { tab: 'Config', eventText: JSON.stringify({ name: 'af_purchase', revenue: 49, currency: 'USD', params: { af_revenue: 49, af_currency: 'USD', af_order_id: 'order_test_1', af_content_id: ['sku_1003'], af_quantity: 1 } }, null, 2), sendAs: '', rawEvent: '', rawVisit: '', logFilter: '', reveal: false };
  const body = h('div', { class: 'drawer-body' });
  const tabsEl = h('div', { class: 'tabs', role: 'tablist' });
  const closeBtn = h('button', { class: 'btn ghost', 'data-testid': 'af.debug.close', 'aria-label': 'Close debug drawer', onClick: () => api.close() }, '✕');
  const root = h('aside', { class: 'drawer', hidden: true, 'data-testid': 'af.debug.drawer', 'aria-label': 'AppsFlyer debug drawer' },
    h('div', { class: 'drawer-head' }, h('strong', {}, 'AppsFlyer web inspector'), closeBtn), tabsEl, body);
  root.hidden = true;
  const fab = h('button', { class: 'fab', 'data-testid': 'af.debug.fab', 'aria-label': 'Open AppsFlyer debug drawer', onClick: () => api.toggle() }, '🐞');
  let unsub = null;

  const copy = async (text, note) => {
    try { await d.win.navigator.clipboard.writeText(text); note.textContent = 'Copied'; } catch { note.textContent = 'Copy failed (select the text manually)'; }
  };
  const field = (label, control, help) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, label), control, help ? h('small', { class: 'muted' }, help) : null);
  const pre = (text, testid) => h('pre', { class: 'out', 'data-testid': testid }, text);

  // ---------- Config ----------
  function configTab() {
    const cfg = d.getConfig();
    const draft = { ...cfg };
    const note = h('p', { class: 'muted', role: 'status' }, '');
    const r = readiness(cfg);
    const status = h('div', { class: 'status' },
      h('span', { class: `pill ${r.sdk.wanted ? (r.sdk.ready ? 'ok' : 'warn') : ''}` }, `Web SDK: ${r.sdk.wanted ? (r.sdk.ready ? 'active' : r.sdk.reason) : 'not used'}`),
      h('span', { class: `pill ${r.s2s.wanted ? (r.s2s.ready ? 'ok' : 'warn') : ''}` }, `S2S: ${r.s2s.wanted ? (r.s2s.ready ? 'active' : r.s2s.reason) : 'not used'}`));
    const rows = SCHEMA.map((def) => {
      let control;
      if (def.type === 'enum') {
        control = h('select', { 'data-testid': `af.config.${def.key}`, onChange: (e) => { draft[def.key] = e.target.value; } }, def.values.map((v) => h('option', { value: v, selected: draft[def.key] === v }, v)));
      } else if (def.type === 'boolean') {
        control = h('input', { type: 'checkbox', checked: !!draft[def.key], 'data-testid': `af.config.${def.key}`, onChange: (e) => { draft[def.key] = e.target.checked; } });
      } else if (def.type === 'number') {
        control = h('input', { type: 'number', min: '0', value: String(draft[def.key]), 'data-testid': `af.config.${def.key}`, onInput: (e) => { draft[def.key] = Number(e.target.value); } });
      } else {
        control = h('input', { type: def.key === 's2sToken' ? 'password' : 'text', autocomplete: 'off', spellcheck: 'false', value: draft[def.key], 'data-testid': `af.config.${def.key}`, onInput: (e) => { draft[def.key] = e.target.value; } });
      }
      return field(`${def.label}${def.apply === 'reload' ? ' ⟳' : ''}`, control, def.help);
    });
    const reloadBtn = h('button', { class: 'btn', hidden: true, 'data-testid': 'af.config.reload', onClick: () => d.win.location.reload() }, 'Reload to apply');
    reloadBtn.hidden = true;
    const exportBox = h('textarea', { rows: '6', 'data-testid': 'af.config.json', 'aria-label': 'Config JSON' });
    exportBox.value = JSON.stringify({ ...cfg, s2sToken: isPlaceholder(cfg.s2sToken) ? cfg.s2sToken : 'REPLACE_WITH_S2S_TOKEN' }, null, 2);
    return h('div', {},
      status, ...rows,
      h('div', { class: 'row' },
        h('button', { class: 'btn primary', 'data-testid': 'af.config.save', onClick: () => {
          const before = d.getConfig();
          const res = d.saveConfig(draft);
          if (!res.ok) { note.textContent = `Not saved: ${res.error}`; return; }
          note.textContent = reloadNeeded(before, d.getConfig()) ? 'Saved. ⟳ fields changed: reload to apply.' : 'Saved and applied.';
          reloadBtn.hidden = !reloadNeeded(before, d.getConfig());
          d.onConfigChanged();
        } }, 'Save'),
        reloadBtn,
        h('button', { class: 'btn', 'data-testid': 'af.config.reset', onClick: () => { d.resetConfig(); note.textContent = 'Reset to defaults. Reload to apply.'; reloadBtn.hidden = false; d.onConfigChanged(); render(); } }, 'Reset')),
      note,
      h('h3', {}, 'Export / import'),
      h('p', { class: 'muted' }, 'Export masks the S2S token. Import keeps your current token when the pasted one is a placeholder.'),
      exportBox,
      h('div', { class: 'row' },
        h('button', { class: 'btn', onClick: () => copy(exportBox.value, note) }, 'Copy JSON'),
        h('button', { class: 'btn', 'data-testid': 'af.config.import', onClick: () => {
          const res = parseImport(exportBox.value);
          if (!res.ok) { note.textContent = `Import rejected: ${res.error}`; return; }
          const merged = { ...res.config }; if (isPlaceholder(merged.s2sToken)) merged.s2sToken = d.getConfig().s2sToken;
          const s = d.saveConfig(merged);
          note.textContent = s.ok ? 'Imported. Reload if ⟳ fields changed.' : `Import failed: ${s.error}`; d.onConfigChanged(); if (s.ok) render();
        } }, 'Import JSON')));
  }

  // ---------- Events ----------
  function eventsTab() {
    const area = h('textarea', { rows: '10', spellcheck: 'false', 'data-testid': 'af.events.json', 'aria-label': 'Event JSON', onInput: (e) => { state.eventText = e.target.value; } });
    area.value = state.eventText;
    const preset = h('select', { 'data-testid': 'af.events.preset', 'aria-label': 'Preset event', onChange: (e) => {
      const p = d.presets[Number(e.target.value)];
      if (p) { state.eventText = JSON.stringify(fromPreset(p), null, 2); area.value = state.eventText; }
    } }, h('option', { value: '' }, 'Preset…'), d.presets.map((p, i) => h('option', { value: String(i) }, p.label || p.name)));
    const sendAs = h('select', { 'data-testid': 'af.events.sendAs', 'aria-label': 'Send via', onChange: (e) => { state.sendAs = e.target.value; } },
      [['', 'Current mode'], ['sdk', 'Web SDK only'], ['s2s', 'S2S only']].map(([v, l]) => h('option', { value: v, selected: state.sendAs === v }, l)));
    const out = h('pre', { class: 'out', 'data-testid': 'af.events.result' }, 'No event sent yet.');
    return h('div', {},
      h('p', { class: 'muted' }, 'Fields: name (required), revenue (number), currency, params (object). Numbers, booleans and arrays are preserved.'),
      h('div', { class: 'row' }, preset, sendAs), area,
      h('div', { class: 'row' }, h('button', { class: 'btn primary', 'data-testid': 'af.events.send', onClick: async () => {
        const p = parseEventJson(area.value);
        if (!p.ok) { out.textContent = `Rejected: ${p.error}`; return; }
        out.textContent = 'Sending…';
        const res = await d.analytics.track(p.event, state.sendAs ? { only: state.sendAs } : {});
        out.textContent = safeJson(res) === '{}' ? 'Nothing sent (see Log).' : JSON.stringify(res, null, 2);
      } }, 'Send')),
      out);
  }

  // ---------- S2S ----------
  function s2sTab() {
    const cfg = d.getConfig();
    const note = h('p', { class: 'muted', role: 'status' }, '');
    const evOut = h('textarea', { rows: '9', spellcheck: 'false', 'data-testid': 's2s.event.json', 'aria-label': 'S2S event payload', onInput: (e) => { state.rawEvent = e.target.value; } });
    const viOut = h('textarea', { rows: '7', spellcheck: 'false', 'data-testid': 's2s.visit.json', 'aria-label': 'S2S visit payload', onInput: (e) => { state.rawVisit = e.target.value; } });
    evOut.value = state.rawEvent; viOut.value = state.rawVisit;
    const curl = h('pre', { class: 'out', 'data-testid': 's2s.curl' }, '');
    const result = h('pre', { class: 'out', 'data-testid': 's2s.result' }, '');
    const ident = () => { const c = d.getConfig(); return { customerUserId: c.customerUserId || undefined, appsflyerId: d.getIdentity().id, hashed: d.getHashed(), ...d.pageContext() }; };
    const updateCurl = (kind, bodyText) => {
      let parsed; try { parsed = JSON.parse(bodyText); } catch { curl.textContent = 'Body is not valid JSON'; return; }
      const r = d.s2s.route(kind);
      const direct = r.via === 'direct';
      curl.textContent = toCurl({ url: r.url, token: direct ? d.getConfig().s2sToken : '', body: parsed, reveal: state.reveal, auth: direct });
    };
    const build = (kind) => {
      try {
        if (kind === 'event') {
          const p = parseEventJson(state.eventText);
          if (!p.ok) throw new Error(p.error);
          state.rawEvent = JSON.stringify(d.s2s.buildEvent({ ...ident(), event: p.event }), null, 2); evOut.value = state.rawEvent; updateCurl('event', state.rawEvent);
        } else {
          state.rawVisit = JSON.stringify(d.s2s.buildVisit(ident()), null, 2); viOut.value = state.rawVisit; updateCurl('visit', state.rawVisit);
        }
        note.textContent = '';
      } catch (e) { note.textContent = `Cannot build: ${e.message}`; }
    };
    const send = async (kind, text) => {
      let parsed; try { parsed = JSON.parse(text); } catch { result.textContent = 'Body is not valid JSON'; return; }
      result.textContent = 'Sending…';
      const res = await d.s2s.sendRaw(kind, parsed);
      result.textContent = JSON.stringify({ ok: res.ok, status: res.status, via: res.via, ms: res.ms, hint: res.hint, response: res.body, error: res.error }, null, 2);
    };
    const route = d.s2s.route('event');
    return h('div', {},
      h('p', { class: 'muted' }, `Route: ${cfg.s2sRoute}. Endpoint: `, h('code', {}, route.url)),
      cfg.s2sRoute === 'direct' ? h('p', { class: 'warn-text' }, 'Direct route: the token is entered by you, kept in memory for this page load only, and never saved. If the field in Config is empty you are asked when a request needs it.') : null,
      h('h3', {}, 'Event'),
      h('p', { class: 'muted' }, 'Built from the JSON in the Events tab. Edit freely, then send the raw body.'),
      h('div', { class: 'row' }, h('button', { class: 'btn', 'data-testid': 's2s.event.build', onClick: () => build('event') }, 'Build from Events tab'),
        h('button', { class: 'btn primary', 'data-testid': 's2s.event.send', onClick: () => send('event', evOut.value) }, 'Send event')), evOut,
      h('h3', {}, 'Visit'),
      h('div', { class: 'row' }, h('button', { class: 'btn', 'data-testid': 's2s.visit.build', onClick: () => build('visit') }, 'Build visit'),
        h('button', { class: 'btn primary', 'data-testid': 's2s.visit.send', onClick: () => send('visit', viOut.value) }, 'Send visit')), viOut,
      note, result,
      h('h3', {}, 'cURL'),
      h('label', { class: 'row' }, h('input', { type: 'checkbox', checked: state.reveal, onChange: (e) => { state.reveal = e.target.checked; } }), h('span', {}, 'Reveal token in cURL (next build)')),
      curl,
      h('h3', {}, 'CORS probe (direct route)'),
      h('p', { class: 'muted' }, 'Sends one POST with a deliberately invalid token to the S2S event endpoint to see whether the browser may read the response.'),
      h('button', { class: 'btn', 'data-testid': 's2s.cors.probe', onClick: async () => { result.textContent = 'Probing…'; const r = await d.s2s.probeCors(); result.textContent = r.message; } }, 'Run CORS probe'));
  }

  // ---------- Log ----------
  function logTab() {
    const output = h('pre', { class: 'out log', 'data-testid': 'af.log.output' }, '');
    const refresh = () => { output.textContent = d.log.text(state.logFilter) || '(empty)'; output.scrollTop = output.scrollHeight; };
    const filter = h('select', { 'data-testid': 'af.log.filter', 'aria-label': 'Filter log', onChange: (e) => { state.logFilter = e.target.value; refresh(); } },
      ['', 'config', 'nav', 'event', 'sdk', 's2s', 'net', 'error'].map((k) => h('option', { value: k, selected: state.logFilter === k }, k || 'all')));
    const note = h('span', { class: 'muted' }, '');
    if (unsub) unsub();
    unsub = d.log.subscribe(refresh);
    refresh();
    return h('div', {}, h('div', { class: 'row' }, filter,
      h('button', { class: 'btn', onClick: () => d.log.clear() }, 'Clear'), h('button', { class: 'btn', onClick: () => copy(d.log.text(state.logFilter), note) }, 'Copy'), note), output);
  }

  // ---------- Identity / privacy ----------
  function identityTab() {
    const cfg = d.getConfig();
    const id = d.getIdentity();
    const st = d.sdkState();
    const note = h('p', { class: 'muted', role: 'status' }, '');
    const cuid = h('input', { value: cfg.customerUserId, 'data-testid': 'af.identity.cuid', 'aria-label': 'Customer user ID' });
    const email = h('input', { type: 'email', placeholder: 'test@example.com', autocomplete: 'off', 'data-testid': 'af.identity.email', 'aria-label': 'Email to hash' });
    const hash = h('code', { 'data-testid': 'af.identity.emailHash' }, d.getHashed().email_hashed || '(none)');
    const landing = d.landing();
    return h('div', {},
      h('h3', {}, 'Identifiers'),
      field('Customer user ID', cuid, 'Opaque id, no PII.'),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onClick: () => { d.analytics.setCustomerUserId(cuid.value); note.textContent = 'CUID applied.'; } }, 'Set CUID')),
      h('p', {}, 'appsflyer_id: ', h('code', { 'data-testid': 'af.identity.afid' }, id.id), ` (${id.source})`),
      h('h3', {}, 'Hashed email (S2S email_hashed)'),
      field('Email (hashed in your browser with SHA-256, never sent in clear)', email),
      h('div', { class: 'row' }, h('button', { class: 'btn', 'data-testid': 'af.identity.hash', onClick: async () => {
        try { if (!email.value.trim()) { d.setHashed({}); hash.textContent = '(none)'; return; } const hx = await sha256Hex(email.value); d.setHashed({ email_hashed: hx }); hash.textContent = hx; } catch (e) { note.textContent = e.message; }
      } }, 'Hash and use')), hash,
      h('h3', {}, 'Web SDK state'),
      pre(JSON.stringify(st, null, 2), 'af.identity.sdkState'),
      h('div', { class: 'row' },
        h('button', { class: 'btn', 'data-testid': 'af.privacy.enable', onClick: () => { note.textContent = d.setMeasurement(true) ? 'enableMeasurement() called' : 'SDK not ready'; } }, 'Enable measurement'),
        h('button', { class: 'btn', 'data-testid': 'af.privacy.disable', onClick: () => { note.textContent = d.setMeasurement(false) ? 'disableMeasurement() called' : 'SDK not ready'; } }, 'Disable measurement'),
        h('button', { class: 'btn', onClick: () => render() }, 'Refresh')),
      h('h3', {}, 'Landing attribution params'),
      pre(Object.keys(landing).length ? JSON.stringify(landing, null, 2) : '(no UTM / click-id / deep_link params in the URL)', 'af.identity.landing'),
      h('h3', {}, 'Reset'),
      h('button', { class: 'btn', 'data-testid': 'af.identity.reset', onClick: () => { d.clearIdentity(); note.textContent = 'Identity cookies and ids cleared. Reload.'; } }, 'Clear identity cookies & ids'),
      note);
  }

  const views = { Config: configTab, Events: eventsTab, S2S: s2sTab, Log: logTab, Identity: identityTab };
  function render() {
    if (unsub && state.tab !== 'Log') { unsub(); unsub = null; }
    clear(tabsEl); clear(body);
    for (const t of TABS) tabsEl.appendChild(h('button', { class: `tab${t === state.tab ? ' active' : ''}`, role: 'tab', 'aria-selected': String(t === state.tab), 'data-testid': `af.tab.${t.toLowerCase()}`, onClick: () => { state.tab = t; render(); } }, t));
    body.appendChild(views[state.tab]());
  }

  const api = {
    root, fab,
    isOpen: () => !root.hidden,
    open(tab) { if (tab && views[tab]) state.tab = tab; render(); root.hidden = false; d.log.add('nav', 'drawer opened'); },
    close() { root.hidden = true; if (unsub) { unsub(); unsub = null; } },
    toggle() { if (root.hidden) api.open(); else api.close(); },
    render,
    setFabVisible(v) { fab.hidden = !v; },
  };
  return api;
}

/** Wire the non-button triggers: Ctrl+Shift+D and a three-finger tap. Returns an unbind function. */
export function bindTriggers(win, doc, drawer) {
  const key = (e) => { if (e.ctrlKey && e.shiftKey && (e.key === 'D' || e.key === 'd')) { e.preventDefault(); drawer.toggle(); } };
  let multi = 0;
  const start = (e) => { if (e.touches && e.touches.length >= 3) multi = Date.now(); };
  const end = (e) => { if (multi && Date.now() - multi < 600 && (!e.touches || e.touches.length === 0)) { multi = 0; drawer.toggle(); } };
  doc.addEventListener('keydown', key);
  doc.addEventListener('touchstart', start, { passive: true });
  doc.addEventListener('touchend', end, { passive: true });
  return () => { doc.removeEventListener('keydown', key); doc.removeEventListener('touchstart', start); doc.removeEventListener('touchend', end); };
}
