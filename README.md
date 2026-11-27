# AF Web Shop: AppsFlyer Web SDK ⇄ S2S test site

A static e-commerce test shop (List → Product → Cart → Checkout → Success, plus Login/CUID) for **Web Performance Measurement**.
It sends the same events as the mobile apps in this repo, and a runtime switch lets you send them through either:

| Mode | What goes to AppsFlyer |
|---|---|
| `sdk` (default) | The **Web SDK** (`AF('pba','event',…)`), loaded from `websdk.appsflyersdk.com` |
| `s2s` | Plain `fetch()` calls to the **S2S API for Web Performance Measurement**: one *visit*, then *events*. No AppsFlyer script is loaded. |
| `both` | Both, with a shared dedup id (`af_customer_event_id`) so you can compare |
| `off` | Nothing (UI only) |

No build step, no dependencies. Hosting is GitHub Pages; tests need Node 22+.

> **Status: not run in a real browser.** All logic is covered by 76 Node tests (including a fake-DOM walk through the shop and the drawer), and the relay was exercised over real sockets against a fake upstream. Nothing here has talked to AppsFlyer's servers or been loaded in Chrome/Safari. See [Unverified](#unverified).

## Quick start

```bash
make web-serve          # from the repo root; or: cd web && python3 -m http.server 8080
open http://localhost:8080/?debug=1
```

`file://` does not work (ES modules + `fetch('data/*.json')`). Open the debug drawer, **Config** tab, and replace the placeholders:

| Field | Value | Where to find it |
|---|---|---|
| Web SDK ID | UUID of the web app | AppsFlyer dashboard → Collaborate → Web SDK → Integrate |
| S2S app ID | `website-<domain>`, e.g. `website-username.github.io` | The *unified app ID*, **not** the Web SDK UUID |
| S2S token | S2S API token | Needed only for the *direct* route (see below) |
| Relay URL | URL of your relay | Default `http://127.0.0.1:8787` (local dev relay) |

Anything still starting with `REPLACE_` means "not available": that transport is skipped, the log says `CONFIG placeholder`, a banner appears, and the shop keeps working. Values are saved in `localStorage` (`af_web_config_v1`) of that browser. To ship defaults instead, edit `DEFAULTS` in `js/config.js`.

Fields marked ⟳ (mode, Web SDK ID, measurement status, advanced verification) apply after a reload because the SDK loads once per page. The rest apply immediately.

## Host on GitHub Pages

1. Make `web/` the root of a repo (or copy its contents into one): `index.html`, `css/`, `js/`, `data/`, `.nojekyll`.
2. **Settings → Pages → Source: GitHub Actions**, push to `main`. `.github/workflows/pages.yml` runs the tests, then publishes only `index.html`, `css`, `js`, `data` (no tests, no relay).
   Alternative with no Actions: Pages → Deploy from branch → `main` / root.
3. The site lives at `https://<user>.github.io/<repo>/`. The AppsFlyer unified app ID is derived from the domain, so register the website as `website-<user>.github.io` (confirm the exact ID in the dashboard).
4. Routing uses `#/…`, so it works under a repo subpath.

If you keep the monorepo, move the workflow to `.github/workflows/` and add `working-directory: web` / `path: web` where marked in the file.

`data/*.json` are copies of `shared/test-events/`. Run `make sync-shared` after editing the originals; `make check` fails if they drift.

## Switching to Server-to-Server

Pick **Mode: s2s** in the drawer, save, reload. The shop then:

1. Sends a **visit** (`POST /v2.0/s2s/visits/app/web/{appId}`) on landing, per the *visit policy* (`session` = new visit after 30 min of inactivity, `every-page`, or `landing-only`). Events wait for the visit to finish, because an event without a prior visit is attributed as organic.
2. Sends each **event** (`POST /v2.0/s2s/inapps/app/web/{appId}`) with `user_id` (`appsflyer_id` and, after login, `customer_user_id`), `event_value` (`af_*` params top-level, others under `custom_parameters`), `event_url`, `timestamp` (ms), `user_agent`, `http_referrer`.
3. Reuses the SDK's `afUserid` cookie as `appsflyer_id` when present, otherwise generates its own id (`af_web_id`).

Body rules are enforced client-side: `event_name` 1-64 chars without `@ = + -`, `user_id` required, `event_url` required on visits, hashed PII must be 64-char SHA-256 hex.

### Two routes

**`relay` (default, recommended)** — the browser posts the same JSON to `{relayUrl}/event` or `/visit`. The relay holds the token, answers CORS only for your origin, adds the real client IP, and forwards to `events.appsflyer.com`.

**`direct` (experiments only)** — the browser calls AppsFlyer with `Authorization: Bearer <token>`.
- **The token is then visible to every visitor.** Use a throwaway token on a private page, never a production one.
- AppsFlyer does not document CORS for this endpoint. The **S2S tab → Run CORS probe** button tells you whether your browser can read the response. If it fails, use the relay.

### Run the relay

Local:

```bash
AF_S2S_TOKEN=<token> APP_ID=website-username.github.io make web-relay
# listens on http://127.0.0.1:8787, allows http://localhost:8080 by default
# ALLOWED_ORIGINS=... PORT=... AF_BASE_URL=... TRUST_PROXY=1 are optional
```

From a GitHub Pages (https) site you need a hosted relay. Cloudflare Worker example:

```bash
cd web/relay
cp wrangler.toml.example wrangler.toml     # set APP_ID and ALLOWED_ORIGINS=https://<user>.github.io
npx wrangler secret put AF_S2S_TOKEN
npx wrangler deploy
```

Then put the worker URL in **Relay base URL**. The relay core (`relay/core.mjs`) is plain `fetch`-style code, so it ports to any runtime. Loopback/private client IPs are not forwarded as `ip`.

### Fully server-side?

This site is a hybrid: a browser is still the source of the visit/event. For a *fully* server-side setup AppsFlyer recommends setting the identifying cookie from an HTTP response (`Set-Cookie`) rather than from JavaScript, because Safari can cap JS-set cookies at 7 days. A static GitHub Pages site cannot set HTTP cookies, so cookie lifetime in `s2s` mode is the limiting factor here.

## Debug drawer

Open with `?debug=1`, **Ctrl+Shift+D**, a three-finger tap, the 🐞 button, or `?deep_link_value=debug`.

| Tab | Use |
|---|---|
| Config | All fields, readiness pills, import/export JSON (token masked), reset |
| Events | Preset or hand-written event JSON; send via the current mode, or force `sdk` / `s2s` |
| S2S | Build the exact event/visit body, edit it, see the (token-masked) cURL, send raw, CORS probe |
| Log | Ring buffer of 500 entries: config, nav, events, SDK calls, S2S results, errors; filter and copy |
| Identity | `appsflyer_id` and its source, CUID, email → SHA-256 for `email_hashed`, SDK cookies, `enableMeasurement()`/`disableMeasurement()`, landing UTM/click-id params, clear identity |

The Web SDK only reports the **page load**; it does not see `#/` route changes. S2S visits follow the visit policy instead, which is useful when comparing the two.

Deep links: `?deep_link_value=sku_1003|cart|checkout|list|debug` routes like the mobile apps (the query string is kept for attribution).

## Events

Same set as the mobile apps: `af_login`, `af_complete_registration`, `af_list_view`, `af_search`, `af_content_view`, `af_add_to_cart`, `af_add_to_wishlist`, `af_initiated_checkout`, `af_purchase`. Mapping lives in `js/eventmap.js`; shop views only call `track()` and never import AppsFlyer code.

## Automation test ids

`data-testid` follows the mobile convention: `shop.search|list|card.<sku>|addToCart|wishlist|qty|cart|cartTotal|checkout|pay|orderId|cuid`, `af.debug.fab|drawer|close`, `af.tab.<config|events|s2s|log|identity>`, `af.config.<key>|save|reset|reload|import|json|placeholderBanner`, `af.mode.badge`, `af.events.preset|sendAs|json|send|result`, `s2s.event.build|send|json`, `s2s.visit.build|send|json`, `s2s.curl|result`, `s2s.cors.probe`, `af.log.filter|output`, `af.identity.cuid|email|hash|emailHash|afid|sdkState|landing|reset`, `af.privacy.enable|disable`.

## Tests

```bash
make web-test        # or: cd web && npm test
```

Covers config/placeholders, payload rules, routing (shared vectors), visit policy, the Web SDK transport, the S2S transport (relay/direct/errors/CORS), the mode matrix and visit-before-event ordering, the relay, and fake-DOM walks of the shop and drawer. Fake DOM + `node:test`, so it does not prove real-browser rendering.

## Unverified

Be explicit about these when reporting results from this site:

- **Not run in a real browser.** Layout, CSS, real `fetch`/CORS behaviour, cookies and the SDK itself are untested.
- **AppsFlyer CORS** for `events.appsflyer.com` is undocumented. That is why the relay is the default.
- **`af_customer_event_id` on the Web SDK side** (added to `eventValue` in `both` mode) is a documented S2S field; whether the SDK/dashboard honours it for dedup is not confirmed.
- **SRI hash** for the advanced verification loader was copied from AppsFlyer's docs on 2026-11-11. If the browser reports an integrity error, re-copy it (`LOADER_INTEGRITY` in `js/transports/websdk.js`).
- **Unified app ID** for `github.io` hosts and whether AppsFlyer accepts a shared `github.io` domain was not checked against a live account.
- S2S for web is documented as a beta API; field names and limits may change.

## Layout

```
web/
├── index.html, css/styles.css
├── js/        app.js (composition root) · config · analytics (mode switch) · routing · visits · payloads · eventmap · identity
│   ├── transports/  websdk.js · s2s.js
│   └── ui/          shop.js · drawer.js · dom.js
├── data/      catalog / events / routing vectors (synced from ../shared)
├── relay/     core.mjs · server.mjs (Node) · worker.mjs (Cloudflare) · wrangler.toml.example
├── tests/     *.test.mjs + fakedom.mjs
└── .github/workflows/pages.yml
```
