# HANDOFF — Restaurant POS (Si Daw Gyi / DataPOS)

ဒီဖိုင်က project ကို လွှဲပြောင်းရရှိသူ developer / agent အတွက် quick start + verification guide ဖြစ်ပါတယ်။
Handoff zip (`restaurant-pos-clean-*.zip`) တွင် **source only** ပါဝင်ပြီး `node_modules/`, `dist/`, `data/` (live DB + uploads), `backups/`, `.env`, `.git/` တို့ကို ထည့်လေ့မထားပါ။

Snapshot: commit `ff85172` — *feat: split remaining multi-section screens into standalone page chunks*

---

## 1. Stack

| Layer | Tech |
|---|---|
| Server | Node.js (>= 22.13), Express 4, built-in `node:sqlite` (`DatabaseSync`), SQLite WAL |
| Client | React 18 + Vite 6, trilingual (MY / EN / ZH), light + dark theme |
| Realtime | SSE — `GET /api/events` (POS), `GET /api/catalog/events` (public catalog) |
| Tests | `scripts/*.mjs` + Playwright (Chromium, headless) |
| Auth | Staff PIN login, bearer token in `localStorage.pos_auth` |

Layout:

```
server/           Express API (routes/, services/, middleware/, db.js, index.js)
client/           Vite app (client/index.html, src/App.jsx, src/screens/*, src/components/*)
client/public/    static assets + service worker (sw.js)
scripts/          smoke + Playwright verification scripts
dist/             build output (created by `npm run build`, NOT in zip)
data/             runtime DB + uploads (created at first run, NOT in zip)
```

`server/index.js` mounts `/api/*` routers, serves `dist/` for the SPA, and exposes `/api/health`.

---

## 2. Requirements

- Node.js **>= 22.13** (needed for `node:sqlite`)
- npm (comes with Node)
- Playwright browsers only if you run the `verify-*.mjs` scripts: `npx playwright install chromium`

---

## 3. Setup & run

```bash
npm install
npm run build            # Vite -> ../dist (relative to client/)
npm start                # node --env-file-if-exists=.env server/index.js
```

Dev mode (two processes):

```bash
npm run dev              # Vite dev server on :5173, proxies /api to :3000
node server/index.js     # API on :3000
```

`start.bat` is the Windows convenience launcher.

### Environment variables (see `.env.example`)

| Var | Meaning |
|---|---|
| `PORT` | HTTP port (default `3000`) |
| `POS_DATA_DIR` | absolute dir for `pos.db`, `pos.db-wal`, `uploads/` — must live **outside** the build/release folder |
| `POS_BACKUP_DIR` | absolute dir for automatic `.db` backups |
| `POS_TRUST_PROXY` | set `1` behind Nginx / hoster TLS termination |
| `NODE_ENV` | runtime only — do **not** set it during `npm run build` |

First boot seeds a fresh DB (staff, menu, tables, inventory). Seeded login PINs:

| Role | PIN |
|---|---|
| owner (ဆိုင်ရှင်) | `1234` |
| cashier (ကောင်တာ) | `1111` |
| waiter (စားပွဲထိုး) | `2222` |

These are seed defaults for a brand-new DB only — a real deployment changes them.

---

## 4. Data-safety rules (follow before any destructive test)

1. Back up the live DB first, e.g. `node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('data/pos.db');d.exec(\"VACUUM INTO 'backups/pre-test.db'\")"`.
2. Run destructive/seed tests against an **isolated temp DB** by pointing `POS_DATA_DIR` at a throwaway directory (commands below already do this).
3. Never wipe or rewrite real orders / shifts / expenses. Unknown test rows (e.g. a `[TEST] QA Vendor` expense) are removed manually by the operator, not by scripts.

`scripts/smoke.mjs` and `scripts/smoke-offline.mjs` already spawn their own server on a random port inside a temp `POS_DATA_DIR`, so they are safe to run at any time.

---

## 5. Verify commands

### 5.1 Build

```bash
npm run build
```

Expect `✓ built in …` and one lazy chunk per screen in `dist/assets/`
(e.g. `PurchaseHistory-*.js`, `AlcoholReport-*.js`, `ProductCategories-*.js`,
`ProductUnits-*.js`, `SettingsShop-*.js`, `SettingsTables-*.js`,
`SettingsStaff-*.js`, `SettingsPrinter-*.js`, shared `ProductDictionary-*.js`).

### 5.2 API + flow smoke (isolated temp DB, self-cleaning)

```bash
npm run smoke
# expect: SMOKE OK — auth, roles, order flow, split payment, discount ceiling, history,
#         backup, reports, expenses, inventory ledger, stock count,
#         suppliers/PO/GRN, analytics, audit log

npm run smoke:offline
# expect: offline draft sync assertions (prints its own summary)
```

### 5.3 Sidebar / page-chunk Playwright gate

Start a throwaway server on the built `dist/`, then run `verify-nav.mjs` against it:

```bash
TMPD=$(mktemp -d)
PORT=3211 POS_DATA_DIR="$TMPD/data" POS_BACKUP_DIR="$TMPD/backups" node server/index.js > "$TMPD/server.log" 2>&1 &
PID=$!
for i in $(seq 1 50); do curl -s -m 2 http://127.0.0.1:3211/api/health >/dev/null && break; sleep 0.3; done

NAV_APP=http://127.0.0.1:3211/ NAV_API=http://127.0.0.1:3211 node scripts/verify-nav.mjs
RC=$?
kill $PID 2>/dev/null; wait $PID 2>/dev/null; sleep 1; rm -rf "$TMPD"
exit $RC
```

Expect the last line:

```
=== NAV VERIFY: 0/401 failing ===
```

What it asserts: sidebar group order, RBAC key lists per role (owner / cashier / waiter),
mobile menu-sheet tiles, `h2 == sidebar label == topbar title` in MY/EN/ZH, no Burmese
leak into EN/ZH chrome, Light + Dark, Desktop `1280×800` / Tablet `768×1024` / Phone
`390×844`, zero horizontal overflow, zero console/page/network errors, plus content parity
between each extracted page and its API (`/api/goods-receipts`,
`/api/product-categories`, `/api/product-units`, `/api/stock-moves`, `/api/inventory/suggestions`,
`/api/analytics/expiring`, `/api/shifts/current`, `/api/credits`, `/api/promotions`, `/api/categories`),
and the removal checks proving old tabs/panels are gone from `Purchasing`, `Performance`,
`Inventory`, `Members`, `MenuAdmin`, `Reports`, `Analytics`.

If you add / move a page, update `scripts/verify-nav.mjs` lists in the same commit:
`NEW_KEYS`, `OWNER_KEYS`, the mobile-tile allow-list, and the parity/removal notes.

### 5.4 Overflow sweep (needs both dev servers running)

```bash
npm run dev &                 # :5173
node server/index.js &        # :3000
OV_WIDTHS=320x568,390x844 OV_ROLES=owner,cashier,waiter node scripts/verify-overflow.mjs
```

Screenshots land in `data/verify-shots/` (git-ignored). The other `scripts/verify-*.mjs`
files are single-feature regression checks from earlier phases and also expect
`:5173` + `:3000`.

---

## 6. Where things live when you change a screen

| Task | Files |
|---|---|
| Add / rename a sidebar page | `client/src/nav.js` (`NAV`, `NAV_GROUPS`, `SETTINGS_LINKS`, `ROLE_NAV`) + lazy import & `switch` case in `client/src/App.jsx` |
| Page implementation | `client/src/screens/<Page>.jsx` (one job per screen — keep it lazily loaded so it becomes its own chunk) |
| Translation | `client/src/i18n.jsx` — every new Burmese source string needs an `EN` and `ZH` entry; `MY` maps to natural Burmese or falls back to the key |
| Shared page chrome (Modal, Field, Seg, toolbar, empty state) | `client/src/components/ui.jsx` |
| Design tokens / page CSS | `client/src/datapos.css`, plus screen-specific classes reused from existing `.ps-*`, `.cmp-*`, `.po-*` families |
| API endpoint | `server/routes/<domain>.js` mounted in `server/index.js`; role gating in `server/middleware/auth.js` |
| Offline drafts / sync | `client/src/offline.js` (used by `App.jsx` and `Order.jsx`) |

Rules that the verification gate enforces:
- one primary job per sidebar entry — do not re-add tabs that duplicate a chunk;
- `<h2>` equals the sidebar label in all three languages;
- RBAC stays owner ⊃ cashier ⊃ waiter, with reporting screens (`/reports/*`, audit) owner-gated inside the screen;
- never reorder `NAV_GROUPS` so that the `system` group is not last (CSS depends on `.nav-group-last`).

---

## 7. Realtime + service worker notes

- `services/sse.js` keeps the client lists; `App.jsx` opens `EventSource('/api/events?token=…')`
  and refreshes kitchen/dashboard on each message.
- Responses for `/api/events` set `X-Accel-Buffering: no` (plus `Cache-Control: no-cache`) so
  the Hostinger edge does not buffer the stream. Removing that header silently breaks live updates.
- `client/public/sw.js` uses a versioned cache name (`pos-vN`), network-first for
  `/index.html` and cache-first for hashed assets. Bump the cache version when the shell changes;
  hashed chunk names handle normal releases.

---

## 8. Deploy (Hostinger Web App)

`DEPLOY-HOSTINGER.md` is the full runbook. Summary:

```bash
git push origin main      # private copy repo   (github-copy:…)
git push hostinger main   # deploy repo         (github-pos:kokolinn284-oss/restaurant-pos)
```

Hostinger auto-builds `npm install && npm run build` and restarts `npm start`.
After a push, confirm:

```bash
curl -s https://restaurant.dataitm.com/ | grep -o 'assets/index-[^"]*\.js'
curl -s https://restaurant.dataitm.com/api/health      # {"ok":true,"db":"up","uptime":…}
```

The served `index-*.js` hash must equal the local `dist/index.html` hash, health uptime should
reset, and each new chunk should return `200` at
`https://restaurant.dataitm.com/assets/<chunk>.js`. Monitor checks must call `/api/health`
with a timeout of at least 10 seconds. `POS_DATA_DIR` stays outside `hbuilds/current` so
releases never touch live data.

---

## 9. Known leftovers / notes for the next operator

- The DB in this zip is absent by design — a fresh `POS_DATA_DIR` seeds demo staff/menu. Copy
  the real `pos.db` + `uploads/` when migrating a live shop, and take a backup first.
- Historical one-off verification scripts (`verify-bar*.mjs`, `verify-login.mjs`,
  `verify-pay.mjs`, `verify-peek.mjs`, `verify-badge.mjs`) are kept for regression reference;
  only `smoke`, `smoke-offline` and `verify-nav` are the release gate.
- Product categories/units master data is intentionally split from `Inventory`; both pages read
  `/api/product-categories` and `/api/product-units` (rename cascades to products automatically,
  deletion is blocked while a name is still in use).
