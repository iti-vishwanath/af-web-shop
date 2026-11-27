// Shop action -> neutral event {name, revenue?, currency?, params}. Transport-agnostic.
// Param names follow shared/test-events/events.json so web, mobile and S2S events line up in reports.

const round2 = (n) => Math.round(n * 100) / 100;

export function cartTotals(lines) {
  const quantity = lines.reduce((s, l) => s + l.qty, 0);
  const total = round2(lines.reduce((s, l) => s + l.product.price * l.qty, 0));
  return { quantity, total, ids: lines.map((l) => l.product.id) };
}

export const events = {
  login: (method = 'email') => ({ name: 'af_login', params: { af_registration_method: method } }),
  register: (method = 'email') => ({ name: 'af_complete_registration', params: { af_registration_method: method } }),
  listView: (skus) => ({ name: 'af_list_view', params: { af_content_list: skus } }),
  search: (q) => ({ name: 'af_search', params: { af_search_string: q } }),
  contentView: (p, currency) => ({ name: 'af_content_view', params: { af_content_id: p.id, af_content_type: p.category, af_price: p.price, af_currency: currency } }),
  addToCart: (p, qty, currency) => ({ name: 'af_add_to_cart', params: { af_content_id: p.id, af_price: p.price, af_quantity: qty, af_currency: currency } }),
  addToWishlist: (p, currency) => ({ name: 'af_add_to_wishlist', params: { af_content_id: p.id, af_price: p.price, af_currency: currency } }),
  initiatedCheckout: (lines, currency) => {
    const t = cartTotals(lines);
    return { name: 'af_initiated_checkout', params: { af_price: t.total, af_quantity: t.quantity, af_content_id: t.ids, af_currency: currency } };
  },
  purchase: (lines, orderId, currency) => {
    const t = cartTotals(lines);
    return {
      name: 'af_purchase', revenue: t.total, currency,
      params: { af_revenue: t.total, af_currency: currency, af_order_id: orderId, af_content_id: t.ids, af_quantity: t.quantity },
    };
  },
};

/** Parse the free-form JSON the Events tab accepts. Numbers/bools/arrays are preserved; invalid JSON is rejected. */
export function parseEventJson(text) {
  let obj;
  try { obj = JSON.parse(text); } catch (e) { return { ok: false, error: `invalid JSON: ${e.message}` }; }
  if (obj === null || typeof obj !== 'object' || Array.isArray(obj)) return { ok: false, error: 'event must be a JSON object' };
  if (typeof obj.name !== 'string' || !obj.name) return { ok: false, error: '"name" (string) is required' };
  if (obj.params !== undefined && (obj.params === null || typeof obj.params !== 'object' || Array.isArray(obj.params))) {
    return { ok: false, error: '"params" must be an object' };
  }
  if (obj.revenue !== undefined && typeof obj.revenue !== 'number') return { ok: false, error: '"revenue" must be a number' };
  if (obj.currency !== undefined && typeof obj.currency !== 'string') return { ok: false, error: '"currency" must be a string' };
  return { ok: true, event: { name: obj.name, revenue: obj.revenue, currency: obj.currency, params: obj.params || {} } };
}

/** Preset from events.json -> neutral event (revenue lifted out of af_revenue for purchase presets). */
export function fromPreset(p) {
  const params = { ...(p.params || {}) };
  const ev = { name: p.name, params };
  if (typeof params.af_revenue === 'number') { ev.revenue = params.af_revenue; ev.currency = params.af_currency; }
  return ev;
}
