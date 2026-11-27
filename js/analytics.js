// Analytics port: the shop only ever calls track() / pageView() / setCustomerUserId().
// This module decides, per the current mode, whether the call goes to the Web SDK, to S2S, to both, or nowhere.
// Placeholder rule: a transport whose config is a REPLACE_* placeholder is skipped and logged as "CONFIG placeholder".

import { readiness } from './config.js';
import { shouldSendVisit } from './visits.js';

export const ACTIVITY_KEY = 'af_web_last_activity';

/**
 * @param {object} d
 * @param {() => object} d.getConfig
 * @param {(patch: object) => void} d.patchConfig       persist a partial config (CUID)
 * @param {{event: Function, setCuid: Function}} d.sdk  facade over transports/websdk.js
 * @param {ReturnType<import('./transports/s2s.js').createS2S>} d.s2s
 * @param {() => {id: string, source: string}} d.getAppsFlyerId
 * @param {() => object} d.getHashed                    hashed PII fields for S2S
 * @param {() => {url: string, referrer: string, userAgent: string}} d.pageContext
 * @param {Storage} d.storage
 * @param {object} d.log
 * @param {() => number} d.now
 * @param {() => string} d.newId
 */
export function createAnalytics(d) {
  let sentVisitThisLoad = false;
  let pendingVisit = null; // events wait for the in-flight visit so AppsFlyer sees visit -> event (else events are organic)

  const lastActivity = () => { try { return Number(d.storage.getItem(ACTIVITY_KEY)) || 0; } catch { return 0; } };
  const touch = () => { try { d.storage.setItem(ACTIVITY_KEY, String(d.now())); } catch { /* ignore */ } };

  function s2sContext(extra = {}) {
    const cfg = d.getConfig();
    return { customerUserId: cfg.customerUserId || undefined, appsflyerId: d.getAppsFlyerId().id, hashed: d.getHashed(), ...d.pageContext(), ...extra };
  }

  async function pageView(force = false) {
    const cfg = d.getConfig();
    const r = readiness(cfg);
    if (!r.s2s.wanted && !force) { touch(); return null; } // Web SDK reports its own page load
    if (!r.s2s.ready) { d.log.add('config', `CONFIG placeholder: S2S visit skipped (${r.s2s.reason})`); return null; }
    const send = force || shouldSendVisit({ policy: cfg.visitPolicy, lastActivityAt: lastActivity(), now: d.now(), sessionMinutes: cfg.sessionMinutes, sentThisLoad: sentVisitThisLoad });
    touch();
    if (!send) { d.log.add('s2s', 'visit skipped (still in the same session per visit policy)'); return null; }
    sentVisitThisLoad = true;
    pendingVisit = d.s2s.sendVisit(s2sContext({ eventId: d.newId() })).catch(() => null);
    return pendingVisit;
  }

  /**
   * @param {{name: string, revenue?: number, currency?: string, params?: object}} ev
   * @param {{only?: 'sdk'|'s2s'}} [opts] manual override from the Events tab (ignores `mode`, still honours placeholders)
   */
  async function track(ev, opts = {}) {
    const cfg = d.getConfig();
    const r = readiness(cfg);
    const eventId = d.newId();
    const out = { eventId };
    d.log.add('event', `${ev.name} [mode=${opts.only ? opts.only + ' (override)' : cfg.mode}]`, ev);
    touch();

    const useSdk = opts.only ? opts.only === 'sdk' : r.sdk.wanted;
    const useS2s = opts.only ? opts.only === 's2s' : r.s2s.wanted;
    const both = r.sdk.wanted && r.s2s.wanted && !opts.only;

    if (useSdk) {
      const ready = opts.only ? !!cfg.webSdkId && !cfg.webSdkId.startsWith('REPLACE_') : r.sdk.ready;
      if (!ready) d.log.add('config', 'CONFIG placeholder: Web SDK event skipped (Web SDK ID is a placeholder)');
      else out.sdk = d.sdk.event(ev, both && cfg.dedupInBoth ? eventId : undefined);
    }
    if (useS2s) {
      const ready = opts.only ? !!cfg.unifiedAppId && !cfg.unifiedAppId.startsWith('REPLACE_') : r.s2s.ready;
      if (!ready) d.log.add('config', `CONFIG placeholder: S2S event skipped (${r.s2s.reason || 'S2S app ID is a placeholder'})`);
      else {
        if (pendingVisit) await pendingVisit;
        out.s2s = await d.s2s.sendEvent({ ...s2sContext({ eventId }), event: ev });
      }
    }
    if (!useSdk && !useS2s) d.log.add('event', cfg.mode === 'off' ? 'mode is off: nothing sent' : 'nothing sent (no active transport)');
    return out;
  }

  function setCustomerUserId(id) {
    const clean = String(id || '').trim();
    d.patchConfig({ customerUserId: clean });
    d.log.add('config', `CUID set to ${clean || '(empty)'}`);
    const cfg = d.getConfig();
    const r = readiness(cfg);
    if (clean && r.sdk.wanted && r.sdk.ready) d.sdk.setCuid(clean);
  }

  return { track, pageView, setCustomerUserId, lastActivity };
}
