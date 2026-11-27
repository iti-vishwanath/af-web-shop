// Shop views: List -> Product -> Cart -> Checkout -> Success, plus Login. Views only talk to `ctx`:
//   ctx.h, ctx.catalog {products, currency}, ctx.cart, ctx.track(ev), ctx.setCuid(id), ctx.navigate(hash), ctx.cuid()
// Analytics is injected via ctx.track so the views never import AppsFlyer code.

import { money } from './dom.js';
import { events, cartTotals } from '../eventmap.js';

const EMOJI = { shoes: '👟', apparel: '🧥', electronics: '🎧', accessories: '🎒', home: '☕', fitness: '🧘' };
const tile = (h, p, big) => h('div', { class: `tile${big ? ' tile-big' : ''}`, 'aria-hidden': 'true' }, EMOJI[p.category] || '🛍️');

export function renderList(ctx, query = '') {
  const { h, catalog } = ctx;
  const q = query.trim().toLowerCase();
  const items = catalog.products.filter((p) => !q || p.name.toLowerCase().includes(q) || p.category.includes(q));
  ctx.track(events.listView(items.map((p) => p.id)));
  const input = h('input', { type: 'search', placeholder: 'Search products', value: query, 'data-testid': 'shop.search', 'aria-label': 'Search products' });
  const form = h('form', { class: 'search', onSubmit: (e) => {
    e.preventDefault();
    const v = input.value.trim();
    if (v) ctx.track(events.search(v));
    ctx.navigate(`#/?q=${encodeURIComponent(v)}`);
  } }, input, h('button', { type: 'submit', class: 'btn' }, 'Search'));
  return h('section', {},
    h('h1', {}, 'Products'), form,
    items.length ? h('div', { class: 'grid', 'data-testid': 'shop.list' }, items.map((p) => h('a', { class: 'card', href: `#/product/${p.id}`, 'data-testid': `shop.card.${p.id}` },
      tile(h, p), h('div', { class: 'card-body' }, h('strong', {}, p.name), h('span', { class: 'muted' }, p.category), h('span', { class: 'price' }, money(p.price, catalog.currency)))))) : h('p', { class: 'muted' }, 'No products match.'));
}

export function renderProduct(ctx, id) {
  const { h, catalog } = ctx;
  const p = catalog.products.find((x) => x.id === id);
  if (!p) return h('section', {}, h('h1', {}, 'Product not found'), h('p', { class: 'muted' }, `Unknown id "${id}"`), h('a', { href: '#/' }, 'Back to products'));
  ctx.track(events.contentView(p, catalog.currency));
  let qty = 1;
  const qtyLabel = h('span', { class: 'qty-val', 'data-testid': 'shop.qty' }, '1');
  const set = (n) => { qty = Math.max(1, Math.min(9, n)); qtyLabel.textContent = String(qty); };
  const status = h('p', { class: 'muted', role: 'status' }, '');
  return h('section', { class: 'detail' },
    h('a', { href: '#/', class: 'back' }, '← Products'),
    h('div', { class: 'detail-grid' }, tile(h, p, true),
      h('div', {}, h('h1', {}, p.name), h('p', { class: 'muted' }, p.description), h('p', { class: 'price big' }, money(p.price, catalog.currency)),
        h('div', { class: 'row' }, h('button', { class: 'btn ghost', 'aria-label': 'Decrease quantity', onClick: () => set(qty - 1) }, '−'), qtyLabel, h('button', { class: 'btn ghost', 'aria-label': 'Increase quantity', onClick: () => set(qty + 1) }, '+')),
        h('div', { class: 'row' },
          h('button', { class: 'btn primary', 'data-testid': 'shop.addToCart', onClick: () => { ctx.cart.add(p.id, qty); ctx.track(events.addToCart(p, qty, catalog.currency)); status.textContent = `Added ${qty} to cart`; } }, 'Add to cart'),
          h('button', { class: 'btn', 'data-testid': 'shop.wishlist', onClick: () => { ctx.track(events.addToWishlist(p, catalog.currency)); status.textContent = 'Added to wishlist'; } }, '♡ Wishlist'),
          h('a', { class: 'btn', href: '#/cart' }, 'Go to cart')),
        status)));
}

export function renderCart(ctx) {
  const { h, catalog } = ctx;
  const lines = ctx.cart.resolve(catalog.products);
  if (!lines.length) return h('section', {}, h('h1', {}, 'Cart'), h('p', { class: 'muted' }, 'Your cart is empty.'), h('a', { class: 'btn', href: '#/' }, 'Browse products'));
  const t = cartTotals(lines);
  return h('section', {},
    h('h1', {}, 'Cart'),
    h('div', { class: 'lines', 'data-testid': 'shop.cart' }, lines.map((l) => h('div', { class: 'line' },
      tile(h, l.product), h('div', { class: 'grow' }, h('strong', {}, l.product.name), h('div', { class: 'muted' }, money(l.product.price, catalog.currency))),
      h('div', { class: 'row' },
        h('button', { class: 'btn ghost', 'aria-label': `Decrease ${l.product.name}`, onClick: () => { ctx.cart.setQty(l.product.id, l.qty - 1); ctx.rerender(); } }, '−'),
        h('span', { class: 'qty-val' }, String(l.qty)),
        h('button', { class: 'btn ghost', 'aria-label': `Increase ${l.product.name}`, onClick: () => { ctx.cart.setQty(l.product.id, l.qty + 1); ctx.rerender(); } }, '+')),
      h('button', { class: 'btn ghost', onClick: () => { ctx.cart.remove(l.product.id); ctx.rerender(); } }, 'Remove')))),
    h('div', { class: 'total' }, h('span', {}, `Total (${t.quantity} item${t.quantity === 1 ? '' : 's'})`), h('strong', { 'data-testid': 'shop.cartTotal' }, money(t.total, catalog.currency))),
    h('a', { class: 'btn primary', href: '#/checkout', 'data-testid': 'shop.checkout' }, 'Checkout'));
}

export function renderCheckout(ctx) {
  const { h, catalog } = ctx;
  const lines = ctx.cart.resolve(catalog.products);
  if (!lines.length) return h('section', {}, h('h1', {}, 'Checkout'), h('p', { class: 'muted' }, 'Nothing to pay for.'), h('a', { class: 'btn', href: '#/' }, 'Browse products'));
  const t = cartTotals(lines);
  ctx.track(events.initiatedCheckout(lines, catalog.currency));
  const pay = h('button', { class: 'btn primary', type: 'submit', 'data-testid': 'shop.pay' }, `Pay ${money(t.total, catalog.currency)}`);
  return h('section', {},
    h('h1', {}, 'Checkout'),
    h('p', { class: 'muted' }, 'Fake payment: nothing is charged and no card data is read.'),
    h('form', { class: 'form', onSubmit: async (e) => {
      e.preventDefault();
      pay.disabled = true;
      const orderId = `order_${ctx.now().toString(36)}`;
      const resolved = ctx.cart.resolve(catalog.products);
      await ctx.track(events.purchase(resolved, orderId, catalog.currency));
      ctx.cart.clear();
      ctx.navigate(`#/success/${orderId}`);
    } }, h('label', {}, 'Name on card', h('input', { value: 'Test Shopper', 'aria-label': 'Name on card' })), h('label', {}, 'Card', h('input', { value: '4242 4242 4242 4242', disabled: true })), pay));
}

export function renderSuccess(ctx, orderId) {
  const { h } = ctx;
  return h('section', {}, h('h1', {}, 'Thank you!'), h('p', {}, 'Order ', h('code', { 'data-testid': 'shop.orderId' }, orderId || '(none)'), ' placed.'),
    h('p', { class: 'muted' }, 'The af_purchase event was sent using the active measurement mode. Open the debug drawer (Log tab) to see exactly what went out.'),
    h('a', { class: 'btn', href: '#/' }, 'Keep shopping'));
}

export function renderLogin(ctx) {
  const { h } = ctx;
  const input = h('input', { value: ctx.cuid(), placeholder: 'e.g. test_user_1 (no email or phone)', 'data-testid': 'shop.cuid', 'aria-label': 'Customer user ID' });
  const msg = h('p', { class: 'muted', role: 'status' }, ctx.cuid() ? `Signed in as ${ctx.cuid()}` : 'Not signed in');
  const go = (ev) => { const id = input.value.trim(); if (!id) { msg.textContent = 'Enter an id first'; return; } ctx.setCuid(id); ctx.track(ev); msg.textContent = `Signed in as ${id}`; };
  return h('section', {}, h('h1', {}, 'Login / Register'),
    h('p', { class: 'muted' }, 'Sets the customer user ID (CUID) on whichever transport is active. Use an opaque id, never PII.'),
    h('div', { class: 'form' }, h('label', {}, 'Customer user ID', input),
      h('div', { class: 'row' }, h('button', { class: 'btn primary', onClick: () => go(events.login()) }, 'Log in'), h('button', { class: 'btn', onClick: () => go(events.register()) }, 'Register'))),
    msg);
}
