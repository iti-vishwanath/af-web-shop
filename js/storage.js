// localStorage with an in-memory fallback (private windows / blocked storage throw on access).

export function createMemoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    clear: () => m.clear(),
    get length() { return m.size; },
    key: (i) => [...m.keys()][i] ?? null,
  };
}

export function pickStorage(win) {
  try {
    const s = win.localStorage;
    const probe = '__af_probe__';
    s.setItem(probe, '1'); s.removeItem(probe);
    return s;
  } catch { return createMemoryStorage(); }
}
