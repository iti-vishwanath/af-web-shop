// Minimal DOM/window double: enough to boot the shop and click through it under `node --test`.
import { createMemoryStorage } from '../js/storage.js';

class Node_ {
  constructor() { this.children = []; this.parentNode = null; }
  appendChild(c) { if (c.parentNode) c.parentNode.removeChild(c); c.parentNode = this; this.children.push(c); return c; }
  removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parentNode = null; return c; }
  append(...ns) { for (const n of ns) this.appendChild(typeof n === 'string' ? new Text_(n) : n); }
  get firstChild() { return this.children[0] || null; }
}
class Text_ extends Node_ {
  constructor(t) { super(); this.data = String(t); }
  get textContent() { return this.data; }
}
export class El extends Node_ {
  constructor(tag) { super(); this.tagName = tag.toUpperCase(); this.attrs = {}; this.listeners = {}; this.className = ''; this.hidden = false; this.value = ''; this.checked = false; this.disabled = false; this.onerror = null; this.onload = null; }
  setAttribute(k, v) { this.attrs[k] = String(v); if (k === 'hidden') this.hidden = true; }
  getAttribute(k) { return this.attrs[k] ?? null; }
  addEventListener(t, f) { (this.listeners[t] ||= []).push(f); }
  removeEventListener(t, f) { this.listeners[t] = (this.listeners[t] || []).filter((x) => x !== f); }
  dispatch(type, ev = {}) { for (const f of this.listeners[type] || []) f({ preventDefault() {}, target: this, ...ev }); }
  get textContent() { return this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.children = []; if (v !== '') this.appendChild(new Text_(v)); }
}

export const findAll = (root, pred, out = []) => { if (root instanceof El && pred(root)) out.push(root); for (const c of root.children) findAll(c, pred, out); return out; };
export const byTestId = (root, id) => findAll(root, (e) => e.attrs['data-testid'] === id)[0];
export const click = (el) => el.dispatch('click');
export const settle = (ms = 15) => new Promise((r) => setTimeout(r, ms));

export function createEnv({ url = 'https://shop.example/', fetchImpl, storage = createMemoryStorage(), ua = 'TestUA/1.0' } = {}) {
  const u = new URL(url);
  const winL = {}; const docL = {};
  const jar = new Map();
  const root = new El('div'); root.attrs.id = 'app';
  const head = new El('head');
  const doc = {
    head, documentElement: head, referrer: 'https://www.google.com/',
    createElement: (t) => new El(t), createTextNode: (t) => new Text_(t),
    getElementById: (id) => (id === 'app' ? root : null),
    addEventListener: (t, f) => { (docL[t] ||= []).push(f); }, removeEventListener: (t, f) => { docL[t] = (docL[t] || []).filter((x) => x !== f); },
    emit: (t, e) => { for (const f of docL[t] || []) f(e); },
    get cookie() { return [...jar].map(([k, v]) => `${k}=${v}`).join('; '); },
    set cookie(s) {
      const [pair, ...attrs] = s.split(';'); const i = pair.indexOf('='); const k = pair.slice(0, i).trim(); const v = pair.slice(i + 1).trim();
      if (attrs.some((a) => /max-age=0/i.test(a))) jar.delete(k); else jar.set(k, v);
    },
    location: { protocol: u.protocol },
  };
  const location = {
    href: u.href, pathname: u.pathname, search: u.search, protocol: u.protocol,
    _hash: u.hash,
    get hash() { return this._hash; },
    set hash(v) { this._hash = v.startsWith('#') ? v : `#${v}`; this.href = `${u.origin}${this.pathname}${this.search}${this._hash}`; for (const f of winL.hashchange || []) f({}); },
    reload() { this.reloaded = true; },
  };
  const win = {
    location, document: doc, localStorage: storage, fetch: fetchImpl, navigator: { userAgent: ua, clipboard: { writeText: async (t) => { win.__clip = t; } } },
    history: { replaceState: (s, t, path) => { const p = new URL(path, u.origin); location.pathname = p.pathname; location.search = p.search; location._hash = p.hash; location.href = p.href; } },
    addEventListener: (t, f) => { (winL[t] ||= []).push(f); }, removeEventListener: () => {},
    PerformanceObserver: undefined,
  };
  return { win, doc, root, head, jar };
}

/** fetch double that records requests; `handler(url, init)` may return a Response or throw. */
export function createFetch(handler) {
  const calls = [];
  const f = async (url, init = {}) => {
    const call = { url: String(url), init, body: init.body ? safeParse(init.body) : undefined };
    calls.push(call);
    if (handler) return handler(call);
    if (String(url).includes('data/catalog.json') || String(url).includes('data/events.json')) throw new Error('data fetch not wired');
    return new Response('{"status":"accepted"}', { status: 202, headers: { 'content-type': 'application/json' } });
  };
  f.calls = calls;
  return f;
}
const safeParse = (s) => { try { return JSON.parse(s); } catch { return s; } };
