// Web user identity.
// - With the Web SDK loaded, the SDK owns the `afUserid` cookie (first-party). We only read it.
// - In S2S-only mode there is no SDK, so we generate our own id and persist it as `af_web_id`.
//   Caveat: a JavaScript-set cookie can be capped to ~7 days by Safari ITP. A server-set HTTP cookie
//   (Set-Cookie header from your own domain) does not have that cap; see README "Full server-side".

export const SDK_COOKIE = 'afUserid';
export const OWN_COOKIE = 'af_web_id';
export const OWN_STORAGE_KEY = 'af_web_id';

export function readCookie(cookieString, name) {
  if (!cookieString) return '';
  for (const part of cookieString.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    if (part.slice(0, i).trim() === name) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch { return part.slice(i + 1).trim(); }
    }
  }
  return '';
}

export function uuid(cryptoImpl = globalThis.crypto) {
  if (cryptoImpl && typeof cryptoImpl.randomUUID === 'function') return cryptoImpl.randomUUID();
  const b = new Uint8Array(16);
  if (cryptoImpl && cryptoImpl.getRandomValues) cryptoImpl.getRandomValues(b);
  else for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/**
 * Resolve the appsflyer_id to send in S2S user_id.
 * @returns {{id: string, source: 'sdk-cookie'|'own-cookie'|'own-storage'|'generated'}}
 */
export function resolveAppsFlyerId({ doc, storage, cryptoImpl } = {}) {
  const cookies = (doc && doc.cookie) || '';
  const sdk = readCookie(cookies, SDK_COOKIE);
  if (sdk) return { id: sdk, source: 'sdk-cookie' };
  const own = readCookie(cookies, OWN_COOKIE);
  if (own) return { id: own, source: 'own-cookie' };
  let stored = '';
  try { stored = (storage && storage.getItem(OWN_STORAGE_KEY)) || ''; } catch { /* ignore */ }
  const id = stored || uuid(cryptoImpl);
  const source = stored ? 'own-storage' : 'generated';
  try { if (storage) storage.setItem(OWN_STORAGE_KEY, id); } catch { /* ignore */ }
  try { if (doc) doc.cookie = `${OWN_COOKIE}=${encodeURIComponent(id)}; Max-Age=34128000; Path=/; SameSite=Lax${doc.location && doc.location.protocol === 'https:' ? '; Secure' : ''}`; } catch { /* ignore */ }
  return { id, source };
}

export function clearIdentity({ doc, storage }) {
  try { storage.removeItem(OWN_STORAGE_KEY); } catch { /* ignore */ }
  for (const n of [OWN_COOKIE, SDK_COOKIE, 'AF_SYNC', 'AF_DEFAULT_MEASUREMENT_STATUS']) {
    try { doc.cookie = `${n}=; Max-Age=0; Path=/`; } catch { /* ignore */ }
  }
}
