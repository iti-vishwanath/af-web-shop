// Cart state persisted in localStorage. Baseline shop logic: knows nothing about AppsFlyer.

export const CART_KEY = 'af_web_cart_v1';

export function createCart(storage) {
  let lines = [];
  try { lines = JSON.parse(storage.getItem(CART_KEY) || '[]').filter((l) => l && typeof l.id === 'string' && l.qty > 0); } catch { lines = []; }
  const subs = new Set();
  const save = () => { try { storage.setItem(CART_KEY, JSON.stringify(lines)); } catch { /* ignore */ } for (const f of subs) f(); };
  return {
    subscribe(f) { subs.add(f); return () => subs.delete(f); },
    add(id, qty = 1) { const l = lines.find((x) => x.id === id); if (l) l.qty += qty; else lines.push({ id, qty }); save(); },
    setQty(id, qty) { const l = lines.find((x) => x.id === id); if (!l) return; if (qty <= 0) lines = lines.filter((x) => x !== l); else l.qty = qty; save(); },
    remove(id) { lines = lines.filter((x) => x.id !== id); save(); },
    clear() { lines = []; save(); },
    count() { return lines.reduce((s, l) => s + l.qty, 0); },
    /** [{product, qty}] for ids that still exist in the catalog */
    resolve(products) {
      const by = new Map(products.map((p) => [p.id, p]));
      return lines.filter((l) => by.has(l.id)).map((l) => ({ product: by.get(l.id), qty: l.qty }));
    },
  };
}
