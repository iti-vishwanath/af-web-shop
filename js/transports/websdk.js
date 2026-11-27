// Transport 1: the AppsFlyer Web SDK (a.k.a. the pixel). Browser loads websdk.appsflyersdk.com and we queue
// calls through the global AF() function, exactly as in "Integrate AppsFlyer Web SDK" (support.appsflyer.com).

export const SDK_ORIGIN = 'https://websdk.appsflyersdk.com';
// Copied from the AppsFlyer docs on 2026-11-11. If the browser reports an integrity error, re-copy it from
// "Integrate AppsFlyer Web SDK > Advanced SDK Verification".
export const LOADER_INTEGRITY = 'sha384-Uncl2YwvjFpFz0PwEfl3bL/0JsOQcDFEpwXHzcN0MBavn9vvFEx5pZxADTq8h+CV';

export function sdkSrc(webSdkId) {
  return `${SDK_ORIGIN}?st=pba&af_id=${encodeURIComponent(webSdkId)}`;
}

/** What the snippet sets on window before the script is injected. */
export function snippetState(cfg) {
  const pba = { webAppId: cfg.webSdkId };
  if (cfg.measurementStatus === false) pba.measurementStatus = false;
  return { id: { pba }, plugins: {} };
}

/**
 * Install the AF queue and inject the SDK once. Returns {loaded, reason}. Idempotent.
 * @param {{win: Window, doc: Document, cfg: object, log: object}} p
 */
export function loadWebSdk({ win, doc, cfg, log }) {
  if (win.__afWebSdkRequested) { log.add('sdk', 'Web SDK already requested on this page load (loads once)'); return { loaded: false, reason: 'already-loaded' }; }
  win.__afWebSdkRequested = true;
  win.AppsFlyerSdkObject = 'AF';
  win.AF = win.AF || function () {
    (win.AF.q = win.AF.q || []).push([Date.now()].concat(Array.prototype.slice.call(arguments)));
  };
  const st = snippetState(cfg);
  win.AF.id = win.AF.id || st.id;
  win.AF.plugins = st.plugins;

  const s = doc.createElement('script');
  if (cfg.advancedVerification) {
    win.AF_LOADER_CONFIG = { baseUrl: SDK_ORIGIN, plugins: ['pba'] };
    s.src = `${SDK_ORIGIN}/manifestLoader.v1.js`;
    s.integrity = LOADER_INTEGRITY;
    s.crossOrigin = 'anonymous';
  } else {
    s.src = sdkSrc(cfg.webSdkId);
  }
  s.async = true;
  s.onerror = () => log.add('error', `Web SDK script failed to load (${s.src}). Ad blocker, CSP or offline?`);
  s.onload = () => log.add('sdk', 'Web SDK script loaded');
  (doc.head || doc.documentElement).appendChild(s);
  log.add('sdk', `Web SDK requested${cfg.advancedVerification ? ' (advanced verification loader)' : ''}`, { src: s.src, id: st.id });
  return { loaded: true, reason: '' };
}

export function eventArgs(ev, eventId) {
  const value = { ...(ev.params || {}) };
  if (eventId) value.af_customer_event_id = eventId; // UNVERIFIED: documented key for dedup on the API side only
  const a = { eventType: 'EVENT', eventName: ev.name, eventValue: value };
  if (typeof ev.revenue === 'number') a.eventRevenue = ev.revenue;
  if (ev.currency) a.eventRevenueCurrency = ev.currency;
  return a;
}

export function sdkEvent(win, ev, eventId, log) {
  const args = eventArgs(ev, eventId);
  const len = JSON.stringify(args.eventValue).length;
  if (len > 1000) log.add('sdk', `eventValue is ${len} chars; the docs say it is truncated above 1000`);
  if (typeof win.AF !== 'function') { log.add('error', 'AF() is not defined: Web SDK was not loaded'); return { ok: false, args }; }
  win.AF('pba', 'event', args);
  log.add('sdk', `AF('pba','event') ${ev.name}`, args);
  return { ok: true, args };
}

export function sdkSetCuid(win, id, log) {
  if (typeof win.AF !== 'function') return false;
  win.AF('pba', 'setCustomerUserId', String(id));
  log.add('sdk', `AF('pba','setCustomerUserId') ${id}`);
  return true;
}

const pba = (win) => win.AF_SDK && win.AF_SDK.PLUGINS && win.AF_SDK.PLUGINS.PBA;

export function setMeasurement(win, enabled, log) {
  const p = pba(win);
  const fn = p && (enabled ? p.enableMeasurement : p.disableMeasurement);
  if (typeof fn !== 'function') { log.add('sdk', 'AF_SDK.PLUGINS.PBA not ready yet (SDK still loading or not loaded)'); return false; }
  (enabled ? p.enableMeasurement : p.disableMeasurement).call(p);
  log.add('sdk', `${enabled ? 'enableMeasurement' : 'disableMeasurement'}()`);
  return true;
}

export function sdkState(win, cookieString = '') {
  const has = (n) => new RegExp(`(?:^|;\\s*)${n}=`).test(cookieString);
  return {
    requested: !!win.__afWebSdkRequested,
    ready: !!(win.AF_SDK && win.AF_SDK.PLUGINS),
    queued: win.AF && Array.isArray(win.AF.q) ? win.AF.q.length : 0,
    cookies: { afUserid: has('afUserid'), AF_SYNC: has('AF_SYNC'), AF_DEFAULT_MEASUREMENT_STATUS: has('AF_DEFAULT_MEASUREMENT_STATUS') },
  };
}

/** Surface the SDK's own network traffic (loader + wa.appsflyer.com/events) in the log, no devtools needed. */
export function observeSdkNetwork(win, log) {
  if (!win.PerformanceObserver) return () => {};
  try {
    const po = new win.PerformanceObserver((list) => {
      for (const e of list.getEntries()) {
        if (!/appsflyer/i.test(e.name)) continue;
        const u = e.name.length > 160 ? `${e.name.slice(0, 160)}…` : e.name;
        const status = e.responseStatus ? ` ${e.responseStatus}` : '';
        log.add('net', `${e.initiatorType || 'resource'} ${u}${status}`, { ms: Math.round(e.duration) });
      }
    });
    po.observe({ type: 'resource', buffered: true });
    return () => po.disconnect();
  } catch { return () => {}; }
}
