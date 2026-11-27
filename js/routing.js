// Hash router + OneLink-style deep link resolution. Pure functions (no DOM).
// Parity with the mobile contract: routing from `deep_link_value` only.
//   sku_* (must exist in the catalog) -> product/<sku>; cart; checkout; list -> /; debug -> drawer.

export function parseHash(hash) {
  const h = String(hash || '').replace(/^#/, '');
  const qi = h.indexOf('?');
  const pathPart = qi >= 0 ? h.slice(0, qi) : h;
  const query = qi >= 0 ? parseQuery(h.slice(qi)) : {};
  const path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
  const [seg0, seg1] = path.split('/').filter(Boolean);
  switch (seg0) {
    case undefined: return { name: 'list', q: query.q || '' };
    case 'product': return seg1 ? { name: 'product', id: safeDecode(seg1) } : { name: 'list', q: '' };
    case 'cart': return { name: 'cart' };
    case 'checkout': return { name: 'checkout' };
    case 'success': return { name: 'success', orderId: seg1 ? safeDecode(seg1) : '' };
    case 'login': return { name: 'login' };
    default: return { name: 'notfound' };
  }
}

const safeDecode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

export const hashFor = (route) => ({
  list: route.q ? `#/?q=${encodeURIComponent(route.q)}` : '#/', cart: '#/cart', checkout: '#/checkout', login: '#/login',
  product: `#/product/${encodeURIComponent(route.id || '')}`,
  success: `#/success/${encodeURIComponent(route.orderId || '')}`,
}[route.name] || '#/');

/** Returns '#/...' | 'debug' | null. */
export function resolveDeepLinkValue(value, skus) {
  if (typeof value !== 'string' || !value) return null;
  if (value === 'cart') return '#/cart';
  if (value === 'checkout') return '#/checkout';
  if (value === 'list') return '#/';
  if (value === 'debug') return 'debug';
  if (value.startsWith('sku_') && skus.includes(value)) return `#/product/${value}`;
  return null;
}

export function parseQuery(search) {
  const out = {};
  const sp = new URLSearchParams(String(search || '').replace(/^\?/, ''));
  for (const [k, v] of sp) out[k] = v;
  return out;
}

export function expandTemplate(tpl, vars) {
  return tpl.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

/** Landing-page attribution context shown in the inspector (what the Web SDK / S2S visit will carry). */
export function landingParams(query) {
  const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'pid', 'c', 'af_adset', 'af_ad',
    'gclid', 'wbraid', 'gbraid', 'msclkid', 'ttclid', 'twclid', 'sccid', 'li_fat_id', 'rdt_cid', 'fbclid',
    'deep_link_value', 'deep_link_sub1', 'deep_link_sub2', 'deep_link_sub3', 'deep_link_sub4', 'deep_link_sub5'];
  const out = {};
  for (const k of keys) if (query[k] !== undefined) out[k] = query[k];
  return out;
}
