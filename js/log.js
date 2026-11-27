// Ring-buffer log shared by the shop, both transports and the debug drawer.
// kinds: config | nav | event | sdk | s2s | net | error

export function createLog(max = 500, now = () => Date.now()) {
  const items = [];
  const subs = new Set();
  return {
    items,
    add(kind, message, data) {
      const entry = { t: now(), kind, message: String(message), data };
      items.push(entry);
      if (items.length > max) items.splice(0, items.length - max);
      for (const fn of subs) { try { fn(entry); } catch { /* a bad subscriber must not break logging */ } }
      return entry;
    },
    clear() { items.length = 0; for (const fn of subs) { try { fn(null); } catch { /* ignore */ } } },
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn); },
    text(filter) {
      return items.filter((e) => !filter || e.kind === filter)
        .map((e) => `${new Date(e.t).toISOString()} ${e.kind.toUpperCase()} ${e.message}${e.data !== undefined ? ' ' + safeJson(e.data) : ''}`)
        .join('\n');
    },
  };
}

export function safeJson(v) {
  try { return JSON.stringify(v); } catch { return String(v); }
}
