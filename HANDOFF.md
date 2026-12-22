# HANDOFF — Restaurant POS (Si Daw Gyi / DataPOS)

ဒီဖိုင်က project ကို လွှဲပြောင်းရရှိသူ developer / agent အတွက် quick start + verification guide ဖြစ်ပါတယ်။
ဆိုင်ရှင် ဖတ်ရန် မြန်မာလို ခရီးလမ်းစာအုပ်ကို `RESTAURANT_POS_JOURNEY_MY.md` မှာ ကြည့်ပါ (technical source of truth = ဒီဖိုင်)။
Handoff zip (`restaurant-pos-clean-*.zip`) တွင် **source only** ပါဝင်ပြီး `node_modules/`, `dist/`, `data/` (live DB + uploads), `backups/`, `.env`, `.git/` တို့ကို ထည့်လေ့မထားပါ။

Snapshot: commit `62cc204` — *feat(sidebar): flatten settings into nine single-click groups*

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

If every `/api` call in the browser comes back `405` with an empty body, another desktop app has
bound `127.0.0.1:3000` more specifically than our `0.0.0.0` listener (seen with Applio) and is
answering instead of the POS. Check with `netstat -ano | findstr :3000`, then start dev against the
next loopback address, which still reaches our bind: `POS_API_TARGET=http://127.0.0.2:3000 npm run dev`
(or open the app at `http://192.168.x.x:3000`). `npm run gate` is immune — it picks a free port.

### Environment variables (see `.env.example`)

| Var | Meaning |
|---|---|
| `PORT` | HTTP port (default `3000`) |
| `POS_DATA_DIR` | absolute dir for `pos.db`, `pos.db-wal`, `uploads/` — must live **outside** the build/release folder |
| `POS_BACKUP_DIR` | absolute dir for automatic `.db` backups |
| `POS_TRUST_PROXY` | set `1` behind Nginx / hoster TLS termination |
| `POS_DEMO` | `1` only on the public showcase instance: freezes master-data deletion, settings, staff, role grants and backup download, and shows the နမူနာ chip (§5.10, §9.2). Unset means a normal till — nothing changes |
| `POS_DEMO_HINT` | free text the login card shows when `POS_DEMO=1` (e.g. `Owner 1234 · Cashier 1111`). Never generated from the seeded PINs |
| `TZ` | `Asia/Yangon` — daily cutoffs use SQL `localtime` (§9.1). Set it in the host environment (a push cannot), and note that `server/db.js` already falls back to it when `TZ` is **absent**; an explicit value — including a wrong one — is honoured and only warned about |
| `NODE_ENV` | runtime only — do **not** set it during `npm run build` |

First boot seeds a fresh DB (staff, menu, tables, inventory). Seeded login PINs:

| Role | PIN |
|---|---|
| owner (ဆိုင်ရှင်) | `1234` |
| cashier (ကောင်တာ) | `1111` |
| waiter (စားပွဲထိုး) | `2222` |

These are seed defaults for a brand-new DB only — a real deployment changes them. `seed()` runs on every
boot but each demo block is gated on `fresh = count('staff') === 0` (`server/db.js`), so deleting a seeded
member, PIN, table or promo is **permanent** — it does not reappear at the next restart. The one
exception is `recipe_items`, which still backfills once for a database that predates the recipe table.

---

## 4. Data-safety rules (follow before any destructive test)

1. Back up the live DB first, e.g. `node -e "const{DatabaseSync}=require('node:sqlite');const d=new DatabaseSync('data/pos.db');d.exec(\"VACUUM INTO 'backups/pre-test.db'\")"`.
2. Run destructive/seed tests against an **isolated temp DB** by pointing `POS_DATA_DIR` at a throwaway directory (commands below already do this).
3. Never wipe or rewrite real orders / shifts / expenses. Unknown test rows (e.g. a `[TEST] QA Vendor` expense) are removed manually by the operator, not by scripts.

`scripts/smoke.mjs`, `scripts/smoke-offline.mjs`, `scripts/verify-tz.mjs` and `scripts/verify-roles.mjs`
already spawn their own server on a random port inside a temp `POS_DATA_DIR`, so they are safe to run at
any time.

The one script that is *meant* to delete live rows is `scripts/purge-demo.mjs` — it clears the
pre-timezone-fix demo ledger (bills, payments, credits, shifts, PO/GRN/stock history, expenses, audit,
sessions) and keeps staff, menu, tables, inventory levels, suppliers, settings and **members**. It is
dry-run by default: without `--yes` it only prints the per-table counts and exits 2. With `--yes` it
checkpoints and refuses to run on a WAL it cannot prove empty, writes a timestamped
`pos.pre-purge-<stamp>.db` beside the DB, **re-opens that backup and aborts if it is unreadable**, then
deletes inside one transaction that rolls back on any error. It never creates a database and never runs a
migration (`user_version` stays put); `seed()` still runs at the next boot but only fills a brand-new
database, so purged demo rows stay gone. Add `--customers` to also drop the three seeded demo members —
off by default because a live shop's regulars and their points live in the same table (one member at a
time is `DELETE /api/customers/:id`, which refuses while bills or unsettled credit still point at the row).
Two consequences
it warns about and does not "fix": `inventory_items.qty` is left at its physical level while the
movements that produced it are gone (do a stock count to reconcile), and clearing `sessions` signs every
till out. Point it at a copy first — `node scripts/purge-demo.mjs --data-dir=<copy> --yes` — and stop the
server before the real run.

`scripts/reset-demo.mjs` belongs to the **showcase instance only** (§9.2). It snapshots the demo database
into `pos.demo-golden.db` (`--save --yes`) and puts it back (`--yes`), so a public demo can be driven by
strangers without the fixtures drifting into a state that demonstrates nothing. Same conventions as
`purge-demo.mjs`: dry-run by default (exit 2), refuses when `pos.db-wal` still holds pages, parks the
file it replaces as `pos.pre-reset-<stamp>.db` (3 kept, `--keep=`), re-opens every copy it writes and
aborts if it cannot be read back. It copies files — it never deletes rows, never runs a migration, and
never touches `data/uploads/`.

---

## 5. Verify commands

### 5.0 One-shot release gate

```bash
npm run gate
```

`scripts/gate.mjs` runs the whole suite in order — `vite build` → `smoke` → `smoke-offline` →
`verify-tz` → `verify-demo` → `verify-nav` → `verify-roles` → `verify-toolbars` → `verify-summary-density` →
`verify-overflow` →
`verify-image-upload` → `verify-pagination` → the probe step (`verify-probes` runs
`verify-printer-studio` + `verify-bill-edit` back-to-back) — and
prints a per-step summary ending with `=== GATE: 0/13 steps failing ===` (exit code 0 only when every
step is clean). Nothing has
to be started by hand: after the build it spawns **its own** `server/index.js` on a free port with
`POS_DATA_DIR` / `POS_BACKUP_DIR` inside a fresh `mkdtemp` folder, serves `dist/` from it, points every
UI gate at that origin, then kills the server and deletes the temp folder (`GATE_KEEP=1` keeps it and
prints the path). The live `data/pos.db` is therefore never opened by a gate run. The two probes do
not use that shared server — each boots its own throwaway one with its own temp dir.

`PASS` spam is swallowed; `FAIL` lines stream through so you can see what broke. Gate env passes
straight through: `GATE_ONLY=nav,toolbars` picks a subset (the build always runs), and `TB_SCREENS`,
`TB_VIEWPORTS`, `TB_THEMES`, `TB_KEEP`, `NAV_*`, `SD_SCREENS`, `OV_WIDTHS`, `OV_ROLES` still work. Overflow defaults to
`OV_ROLES=owner,waiter` — the `cashier` rows at 320/390 are 403 permission noise (§5.6), opt back in with
`OV_ROLES=owner,cashier,waiter npm run gate`. Each step has a 5–10 min watchdog that kills a hung
Playwright run instead of wedging the suite.

The individual sections below stay useful when you only want one gate against servers you already have
running.

Measured on this machine at `62cc204`: **≈22 min** total — build 1.4s, `smoke` 2.9s,
`smoke-offline` 1.2s, `verify-tz` 6.5s (`0/22`), `verify-demo` 2.3s (`0/48`), `verify-nav` 341.3s
(`0/428`), `verify-roles` 112.5s (`0/118`), `verify-toolbars` 273.8s (`0/274`),
`verify-summary-density` 192.5s (`0 failing`), `verify-overflow` 113.0s (`0/76`),
`verify-image-upload` 40.1s (`0/56`), `verify-pagination` 6.8s (`0/183`), `verify-probes` ≈4m9s
(printer studio `0/48` + bill edit 56s `0/16` = `0/64`; the studio 3m12s timing is from the 41-probe run)
— `=== GATE: 0/13 steps
failing ===`. The nine-group sidebar is what pushed `verify-nav` and `verify-roles` up: the roles
gate now also walks a `800×393` drawer and the five-row system group, and the nav gate sweeps nine
group headers per language.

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
# expect: SYNC OK — offline draft create, items/modifiers, epoch-stamped timestamps,
#         idempotent retry, role guard, validation
```

### 5.3 Sidebar / page-chunk Playwright gate

Against your own running server (for a single re-run while debugging); `npm run gate` does this
step with a throwaway server and needs nothing started:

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
=== NAV VERIFY: 0/428 failing ===
```

What it asserts: sidebar group order (nine groups, three to five rows each, every key placed
exactly once), RBAC key lists per role (owner / cashier / waiter), mobile menu-sheet tiles,
`h2 == sidebar label == topbar title` in MY/EN/ZH, no Burmese leak into EN/ZH chrome — including
the nine group headers, which are swept from `snapshot().caps` and were not covered before,
Light + Dark, Desktop `1280×800` / Tablet `768×1024` / Phone
`390×844`, zero horizontal overflow, zero console/page/network errors, plus content parity
between each extracted page and its API (`/api/goods-receipts`,
`/api/product-categories`, `/api/product-units`, `/api/stock-moves`, `/api/inventory/suggestions`,
`/api/analytics/expiring`, `/api/shifts/current`, `/api/credits`, `/api/promotions`, `/api/categories`),
and the removal checks proving old tabs/panels are gone from `Purchasing`, `Performance`,
`Inventory`, `Members`, `MenuAdmin`, `Reports`, `Analytics`.

If you add / move a page, update `scripts/verify-nav.mjs` lists in the same commit:
`NEW_KEYS`, `OWNER_KEYS` (the whole rail in group order — the nine settings rows are part of it now),
`OWNER_ONLY_KEYS` (modules hidden from Cashier until granted, which includes every
`settings`-module key), `SETTINGS_EXTRA` (mobile-tile allow-list), and the parity/removal notes.
The sidebar is an exclusive accordion now (the phone drawer is the one exception — every group renders
open), so the gate expands the group header it needs through `revealCap()`
instead of seeding every group open. `revealCap()` must never click a nav row to reveal one: the
settings rows are leaves, so a stray click navigates and poisons the accordion assertions.

### 5.4 Dynamic role permissions + UI-kit Playwright gate

Fully self-contained — it spawns its own server on an OS-assigned free port (bind `0`, read it back)
inside a throwaway `POS_DATA_DIR`, so run it right after `npm run build` (it drives `dist/`, nothing to
start or stop). It used to guess a `33xx` port, which sits on MySQL's `3306`: a local mysqld holding
`127.0.0.1:3306` still let the app bind `0.0.0.0:3306`, so the health probe answered from MySQL and the
gate aborted with `ROLES VERIFY ABORT: server did not start` while the code was fine.

```bash
node scripts/verify-roles.mjs
# expect the last line: === ROLES VERIFY: 0/118 failing ===
```

What it asserts: desktop `.content` renders full width (`max-width: none`) and the phone shell is a
2 px full-bleed (`padding-left/right: 2px`) with zero horizontal overflow; the sidebar renders one
`.nav-cap-btn` per group (nine) as an exclusive accordion — open one header closes the previous one, the
open group follows the route, `localStorage.pos_nav_group` holds that single key, the collapsed
rail intentionally shows every icon (which is why `sideCollapsed ||` stays in the open predicate),
one click on the shop-settings header mounts all five settings rows with **zero** `.nav-sub-btn`
left in the DOM, the five-row group still fits `1280×800` without `#sidebar-nav` scrolling, and the
group owning the route is the one that reopens when the rail is expanded again; at ≤980 px the drawer
renders all nine groups open with only the route's group plated, and at `800×393` it keeps nine
40 px-tall caps reachable with the list scrollable and no horizontal bleed;
`ဖောက်သည်များ / Customers / 客户管理` and
`လုပ်ဆောင်မှုမှတ်တမ်း / Audit Log / 操作日志` match across sidebar, `<h2>` and topbar in all three
languages; the Role Permissions screen renders 60 toggles on desktop and 15 full-bleed cards on phone
across `1280×800` / `768×1024` / `390×844` × Light + Dark × MY/EN/ZH; a grant survives reload, unlocks
the API for that role and appears in that role's sidebar (and the flat `system_shop` group keeps
`settings-roles` / `settings-staff` owner-only); Reset Defaults revokes it again; the Trusted Cashier
preset grants Reports + Analytics but not Audit; AuditLog header/cell text is not clipped at 1280;
the Order screen exposes the `အမျိုးအစားမသတ်မှတ်` (Uncategorized) chip in all three languages; the
Waiter surface stays `tables + kitchen` everywhere — all with zero console/page/network errors.

The gate writes only to its temp DB (it even seeds a dangling `category_id` there to force the
Uncategorized chip). If you change the permission model, extend this script rather than `verify-nav`.

### 5.5 Overflow sweep (dev servers, or `npm run gate` for a throwaway server)

```bash
npm run dev &                 # :5173
node server/index.js &        # :3000
OV_WIDTHS=320x568,390x844 OV_ROLES=owner,cashier,waiter node scripts/verify-overflow.mjs
```

Screenshots land in `data/verify-shots/` (git-ignored). The other `scripts/verify-*.mjs`
files are single-feature regression checks from earlier phases and also expect
`:5173` + `:3000`.

### 5.6 Toolbar standard gate (dev servers, or `npm run gate` for a throwaway server)

Every screen renders **one** unified query/action row — `.data-toolbar.qbar` inside
`.data-toolbar-wrapper` — built by one of three public components in
`client/src/components/DataTableToolbar.jsx`:

| Screen kind | Component | Slot order (LTR, one row) |
|---|---|---|
| List / CRUD (`MenuAdmin`, `Inventory`, `Suppliers`, `DailySales`, `AuditLog`, …) | `DataTableToolbar` | `[🔍 Search][📅 Range][filter chips ≤2][⚙ Advanced][↕ Sort][▦ View][▾ Summary]` → spacer → `[secondary tools][⬇ Export][⬆ Import][➕ Emerald Add]` → `[⊞ More]` |
| Report / analytics (`Reports`, `Analytics`, `Compare`, `CostControl`, `Performance`, `AlcoholReport`) | `ReportToolbar` | `[ဒီနေ့][၇ ရက်][၃၀ ရက်][ဒီလ][ရွေး…][▾ Summary]` → spacer → `[tools][⬇ Export][➕][⊞ More]` |
| Action-only (`Dashboard`, `Kitchen`, `Purchasing`, `Shifts`, `Settings*`, `Tables`) | `ActionBar` | `[▾ Summary]` → spacer → `[tools][➕ / 💾 Emerald]` → `[⊞ More]` |

Non-negotiables the gate checks: Search (or date presets) is always the leftmost slot and no
action button ever sits to its left; `[➕]` and `[⊞ More]` are always the last two; one row only
(no stacked toolbars, no controls left in `.page-head`); identical height + radius for every control
(`40px`/`11px` desktop & tablet, `42px`/`10px` phone) from `--kit-ctrl-h` / `--kit-ctrl-r` in
`client/src/ui-kit.css`; 8 px gaps; no bar scroll, no clipped tail, no page overflow; zero
console/page/network errors. Labels collapse to icon-only from the bar's own width
(`@container qbar (max-width: 1000px)`) plus the `1421px` tool-label rule, because the sidebar eats
~260 px that a viewport media query cannot see — **except the emerald primary action**, which is the
one control meant to be read: `.qbar .qbar-add .btn` keeps `white-space: nowrap` and its label until
the bar itself drops under `700px`. Bars that carry nothing on the left get `.qbar-sparse` (the QBar
derives it when there is no search / range / group / advanced / sort / view slot), and a sparse bar
keeps its CTA label at every width because the row has the space for it. That is why every
`primaryAction` label must be wrapped in `<span className="lbl">` — a bare text node is invisible to
those collapse rules and gets squeezed into the icon-only square instead of hidden.
A screen whose heading already states the action may drop the words instead: give the button
`className="btn btn-add icon-cta"` and an `aria-label` + `title` (`Dashboard` does this). `.icon-cta`
holds a fixed `64px` width — wider than the bare `42px` square, so the primary action still reads as
the main target — and the gate rejects an icon-only CTA that is unnamed or narrower than `56px`.
`useToolbarBreakpoint()`
(`client/src/components/useToolbarBreakpoint.js`) returns `phone | tablet | desktop | wide`. Phones fold
Advanced / Sort / Export / tools / Summary into the `⊞ More` bottom sheet (`QuerySheet` in
`client/src/components/datapos.jsx`). Excel **Import** is the one control that never competes for
desktop room: it keeps its More-sheet option on every tier and only earns a `[⬆ Import]` chip at `wide`,
because `MenuAdmin`'s desktop row (search + 2 filters + sort + view + summary + export + add + more)
has no space for a 106 px chip inside its 1020 px bar.

**Any screen that renders a summary block must drive it from the toolbar chip**, not from a
`useState(true)` next to the section. Pass `summary={{ open, onToggle, label }}` to the bar and render
the block inside `<SummarySection bare open={…} onOpenChange={…}>`; `ReportToolbar` forwards `summary`
to QBar exactly like the other two wrappers, so report screens are not exempt. State comes from
`useSummaryToggle(navKey, defaultOpen = true)` (`client/src/components/datapos.jsx`), which persists one
JSON map at `localStorage.pos_summary` — `{"sales": false, …}`, a missing key meaning "default open" —
so a collapse survives navigation and reload, and the default-open screen is never a write. Put the
summary block *after* its toolbar: a block above the bar reads as if the chip belonged to the previous
section. The gate asserts the chip is present at every non-phone tier (`no-summary-chip`), absent on
phones (`summary-not-folded`), and probes `sales` twice directly — collapse at `1600` must store
`pos_summary.sales === false`, drop the `.dsummary`, and still be collapsed after navigating away and
back; at `390` the toggle must appear only as a `⊞ More` sheet option that closes the sheet and toggles
the block. One deliberate exception: `DataTableToolbar` swaps the whole row for the
`.bulk-actions-bar` while rows are selected, so the chip disappears with it — that is the selection
state, not the screen, and the gate never selects rows. Entry forms count too: `Purchasing` folds its
live `pe-totals` block behind the chip (default open) rather than keeping the totals uncollapsible.
Summary cards use the house pattern — `<div className="stat-grid compact">` of `.stat-card` tiles with
an `amber | indigo | rose` tone accent (`styles.css`) — as on `Inventory`, `StockMovements`,
`ExpiringItems`, `Promotions`, `MenuAdmin`, `Kitchen`, `AuditLog` and `Performance`, whose cards are
derived only from data the screen already loads. `29` of the `34` toolbar screens carry a chip; the
five `settings*` screens are forms and masters with nothing to summarise.

**Summary card size is one contract, not per-screen styling.** Every stat card the app renders lives
inside `SummarySection`'s `.dsummary-body`, so the density rules are grouped once at the end of
`styles.css` under `.dsummary-body .stat-card / .stat-card-modern / .glance-card / .dcard.ps-stat` —
never by editing a screen's own CSS. Measured ceilings (`verify-summary-density`): modern cards
`92px` at `1280` (`100/108/120` down the tiers), plain `78px` (`88px` when the card carries a
data-bearing `small`), glance and stock-master (`ps-stat`) `64px`; type scale `11px` label /
`16.5px` value, `≤12px` padding, and the card must not clip its amount or overflow the document.
Specificity is deliberately `(0,2,0)` so the older `.stat-grid.compact` tier `(0,2,1)` keeps its own
tighter numbers (`audit`, `stock-moves`, `inventory`, `menu` — the gate asserts
`small { display: none }` and `≤78px` there). A new summary screen adds one entry to `SCREENS` with its
minimum card counts (`modern` / `plain` / `glance` / `ps`, or `panel: true` for a totals block like
`purchasing` / `shifts`); `DETAIL` lists the screens proven in all four tiers and both themes. Card copy
follows the same rule: a sub-line that only restates the title is deleted, a sub-line that carries data
stays — and an action inside a card rides the label row at label size (`.scm-act`), because
`.link-btn`'s 36px tap target would push the card past its cap.

```bash
npm run dev & node server/index.js &   # :5173 + :3000
node scripts/verify-toolbars.mjs
# expect the last line: === TOOLBAR VERIFY: 0/274 failing ===
```

Filters: `TB_SCREENS=menu,inventory` · `TB_VIEWPORTS=desktop,tablet,phone,wide` · `TB_THEMES=light,dark` ·
`TB_KEEP=1` (screenshot every pass, not just failures) · `TB_APP` / `TB_API`. Screens are declared in
the `SCREENS` list with `bar: 'query' | 'range' | 'action'`, `add`, `range`, `summary`; add the key there in the
same commit when you add a screen.

The `wide` tier (`1600×900`) carries one extra assertion the others do not: **every label must be
visible and un-truncated**. `measure()` probes each `.dchip`, `.qbar-tools > .btn` and `.qbar-add .btn`
(via `Range.getBoundingClientRect()` so a `display:none` label measures `0`) and fails with
`wide-labels=…` / `wide-truncated=…` if text is hidden or ellipsised. That is what proves the label
collapse at `≤1420px` / `@container qbar ≤1000px` is deliberate tiering rather than a styling bug —
run `TB_VIEWPORTS=wide node scripts/verify-toolbars.mjs` after touching any qbar CSS. Icon-only by
design and therefore exempt from that probe: `[⊞ More]`, `[▾ Summary]`, and a `.qbar-add .btn.icon-cta`;
the exempt CTA is instead checked at every viewport for an accessible name and `≥56px` width
(`icon-cta-unlabelled` / `icon-cta-width=…`).

```bash
OV_WIDTHS=320x568,390x844 node scripts/verify-overflow.mjs   # 0/76 for owner,waiter
```

The 6 remaining `cashier/* @320/@390` rows in that sweep are 403 console noise, not layout: default
cashier permissions deny `reports` / `analytics`, and `Dashboard` / `ExpiringItems` / `DailySales`
still call those endpoints before the panel renders its "no permission" state.

### 5.7 Dish-photo upload + CSP gate (self-contained, throwaway DB)

```bash
node scripts/verify-image-upload.mjs          # 0/56 failing, ~40s
```

Drives the built `dist/` against its own `mkdtemp` server on port `4600+rand(120)`. It generates a
1400×1100 high-entropy PNG in-browser, uploads it through `ImagePickerModal`, and asserts the POST body
is a **re-encoded** webp/jpeg under 220 KB (not the source), that the response is `/uploads/img_*`,
that `edit.image` never holds a `data:` URI, that the file serves back as an image ≤800px on the long
edge, that a 400×300 file is not upscaled, and that it survives `PATCH /api/items/:id` into the menu
card after reload. Failure paths: a forced 500 and an aborted request must keep both overlays open with
a localized inline error (English UI must show zero Burmese), and the Web URL tab is checked for
invalid / valid / dead-URL / recovery states plus `img-src 'self' data: blob: https:` on the document
CSP while `/uploads` keeps its stricter one. Ends with a my/en/zh × light/dark × 320×568 / 390×844 /
1280×800 sweep that the three picker tabs sit on visible rows with no side-scroll and Confirm is inside
the viewport. No env filters; screenshots of failures land in `data/verify-shots/`.

### 5.8 Server paging + totals gate (self-contained, throwaway DB)

```bash
node scripts/verify-pagination.mjs        # 0/183 failing, ~6s
```

Boots its own server on `4700+rand(150)` with a fresh `mkdtemp` `POS_DATA_DIR`, then bulk-seeds
1005 paid bills **on one day**, 250 members, 260 credits, 400 expenses, 70 shifts, 150 POs, 130 GRNs
and 200 ledger entries straight into the DB, so every limit actually bites. For each list endpoint
(`/api/customers`, `/api/orders/history`, `/api/credits` open + `?all=1`, `/api/shifts`, `/api/expenses`,
`/api/purchase-orders`, `/api/goods-receipts`, `/api/supplier-ledger`) it walks pages 60 at a time and
asserts: the payload shape is unchanged (arrays stay arrays, `{rows|orders|receipts|entries}` stays an
object), `X-Total-Count` equals an independent SQL `COUNT(*)`, no row repeats and none is missing, page 1
is byte-stable across repeat calls, the documented default limit applies when `limit` is absent or junk,
and `limit=99999&offset=-5` clamps to the documented max at offset 0.

Totals that must survive paging come from SQL and are compared row by row in JavaScript: the credits
`X-Total-Outstanding` at `limit=2` equals `SUM(amount - paid) WHERE settled_at IS NULL` (and the bootstrap
number), and expenses `count/total/cash/bank/byCategory` describe the whole filtered range while only 25
rows come back. `/api/reports/summary` on the 1005-bill day must still match — `byMethod` against a temp
table `JOIN`, `topItems/byHour/cost/alcohol` against an `IN (SELECT id …)` subquery, plus `total/discount/
netSales/avg/profit/expenses` replayed in plain JS — which is the regression that the old
`IN (?, ?, … ${ids})` build could not survive past 999 bills. An empty day must answer 200 with zeroed
aggregates, `/api/health` must carry `timezone` + `tzOffsetMinutes`, `X-Total-Count` must be listed in
`Access-Control-Expose-Headers`, and `/api/orders`, `/api/orders/history`, `/api/suppliers` must stay
parseable for callers that never read headers.

The `[tz]` boot warning itself is not asserted here (this gate inherits the developer's zone); the
`TZ=Asia/Yangon` proof lives in §5.9, which boots its own servers with the zone forced either way.

Search is server-side too, which is what makes paging safe: `/api/credits?q=` matches member name, phone,
credit note and bill number, `/api/orders/history?q=` matches bill number, table, walk-in name and phone,
and `/api/goods-receipts?q=` matches GRN number, supplier name, invoice number and PO number — `listGrns`
carries the same joins inside its `COUNT(*)`, so `X-Total-Count` cannot disagree with the page. For all
three, the gate fetches the **whole** ledger/history/receipt list, filters it in JavaScript, then compares
that id set against the endpoint paged 7 (credits) / 9 (history) / 7 (receipts) rows at a time — so a match
sitting on page 12 cannot hide behind an unloaded page — and asserts `X-Total-Count` equals the whole-ledger
match count while `X-Total-Outstanding` stays the global unpaid sum. The screens therefore keep an *applied*
query (`appliedQ`) separate from the search box: Credits, Purchase History and Members apply it 250ms after
typing, Daily Sales and Expenses apply it on Enter and release it the moment the box is cleared, so an
appended page can never mix two searches. Payment status on Purchase History stays a local refinement
because it is derived from `invoice_total - paid_amount`.

### 5.9 Shop-clock gate: process zone, SQLite agreement, offline epochs (self-contained)

```bash
node scripts/verify-tz.mjs          # 0/22 failing, ~6s
```

Two clocks write the ledger and they are not the same one. `new Date()` answers from Node's bundled
ICU; `datetime('now','localtime')` — the default for every timestamp column and the expression behind
every daily cutoff — answers from the C library, which needs `/usr/share/zoneinfo`. A slim container
can therefore report `+06:30` to `/api/health` while still storing UTC rows, so the gate asserts **both**
readings and that they agree. It spawns its own servers (ports `4760+rand(30)` / `4791+rand(20)`, each
with a private `POS_DATA_DIR`) for two boots:

- **`TZ` absent** — how a Hostinger instance that runs `node server/index.js` straight arrives.
  `server/db.js` must fall back to `Asia/Yangon`, so `tzOffsetMinutes` **and** `sqliteTzOffsetMinutes`
  are 390, `tzConsistent` is true, `timezone` names the Yangon zone, `bootstrap`
  `server_tz_offset_minutes` is 390, and a correctly configured host must print **no** `[tz]` warning.
- **`TZ=UTC` on purpose** — an explicit operator value still wins (both clocks read 0) and the boot
  prints `… Start with TZ=Asia/Yangon`. The fallback must never silently override the panel setting.

Then it unit-checks `naiveShopTs` (`server/utils/helpers.js`) — the instant→wall-clock renderer for
offline drafts: 04:00Z must read `10:30`, a 17:45Z bill must land on the **next** shop day, and
`null`/`0`/`-1`/`NaN`/`'x'`/past-the-epoch-range must yield `null` rather than a garbage timestamp.

The matching wire contract, covered by `scripts/smoke-offline.mjs`: every stamp in
`client/src/offline.js` carries a naive device string **plus** its epoch (`opened_at_epoch`,
`created_at_epoch`, `sent_at_epoch`, `paid_at_epoch`, sent as `openedAtEpoch`… in the
`POST /api/sync/order` body). `server/routes/orders.js` resolves each one as
`naiveShopTs(epoch) || normalizeTs(string)`, so **the epoch is the authority** and the naive string only
serves drafts stored by a build that predates the epoch fields — an older client keeps working, a
phone in another zone cannot move a bill. The smoke case sends decoy device strings (`2026-01-03 23:30:00`
with the epoch of 04:00Z) and asserts `opened_at`, `closed_at`, item `sent_at`/`created_at` and the
payment `paid_at` all land on `10:30`/`11:00` shop time.

---

### 5.10 Demo instance gate: frozen writes, a working till, snapshot restore (self-contained)

```bash
node scripts/verify-demo.mjs        # or: GATE_ONLY=demo npm run gate
```

Two requirements pull against each other on the showcase box and the gate asserts both, against two
servers it spawns itself (`3981` with `POS_DEMO=1`, `3982` without it) on throwaway data dirs:

- **Frozen** (`403` **with `demo: true` in the body**, which is how a guard refusal is told apart from
  an RBAC `403`): `DELETE /api/items|categories|tables/…`, `POST /api/items/bulk-delete`,
  `POST /api/inventory/bulk-import`, `PATCH /api/settings`, `POST|PATCH /api/staff…`,
  `PUT /api/role-permissions`, `POST /api/role-permissions/reset`, `GET /api/backup`.
- **Free**: open a takeaway bill, add a line, delete that line again, create a dish, edit its price,
  settle the bill. A visitor who cannot run a sale is not evaluating a POS, so the rule is *you may add
  and use, you may not destroy or reconfigure* (`server/utils/demo.js`).
- **Inert when the flag is off**: the same deletes/patches/backups must go through untouched on a normal
  instance, and `/api/shop`, `/api/bootstrap`, `/api/health` must report `demo: false` — the shop till
  gains nothing and loses nothing from this code path.
- **Snapshot round-trip**: `--save --yes` writes `pos.demo-golden.db`, a row inserted afterwards is gone
  after `--yes`, a run without `--yes` exits 2 and writes nothing, and restoring twice stays clean.

`/api/shop` is public, so it also carries `demo_hint` — the free text in `POS_DEMO_HINT` (e.g.
`Owner 1234 · Cashier 1111 · Waiter 2222`) that the login card shows. It is deliberately **not** derived
from the seeded PINs: hosts change them, and a hint that outlives the change is worse than none.

Windows note, since the gate runs on this machine: `child.kill('SIGTERM')` cannot be caught there, so the
killed server leaves a non-empty WAL behind. `shutdown()` checkpoints it the way a clean exit would, and
that is also the state a `systemctl stop` leaves on the real host — the WAL guard in `reset-demo.mjs`
still means what it says.

### 5.11 Paid-bill amend + void probe (gate step 13)

```bash
node scripts/verify-bill-edit.mjs
# expect the last line: === BILL EDIT: 0/16 failing ===
```

Self-contained like the roles gate: it spawns its own server on an OS-assigned port with a throwaway
`POS_DATA_DIR` / `POS_BACKUP_DIR` (env prefix `BE_`), seeds an open shift + one test dish, then drives
`dist/` through four paid bills and a live till — so run it right after `npm run build`. It runs in
the release gate as **step 13** together with the printer-studio probe (`verify-printer-studio`,
env prefix `PS_`): `scripts/verify-probes.mjs` runs both back-to-back, forwards their output, and
sums the two `=== N failing ===` lines into one `=== PROBES: 0/N failing ===` step summary.

What it asserts: same item + price + add-ons + note folds into one cart row (API and UI tap), the
receipt-modal footer shows ပြင်မည် / ဘီလ်ပယ်ဖျက် for the owner and a shield icon instead of the trash
for an ungranted cashier, an owner amend (qty 3→2) recomputes the total with no PIN, a wrong owner PIN
is rejected inside the modal, a PIN-keyed amend saves and the audit log names the approver, a
`sales.edit` grant amends at the discount ceiling without a PIN but an over-ceiling discount brings
the PIN row back, the grant resets afterwards, a wrong-PIN void leaves the dialog open with the server
message toasted, a correct-PIN void deletes the bill and its money from the paid list, the amend/void
buttons never leak outside a modal, and the amend modal fits `390×844` and `320×568` with ≥40 px footer
buttons and zero horizontal overflow.

### 5.12 Bluetooth link unit test (standalone, no browser)

```bash
node scripts/test-ble-link.mjs
# expect the last line: === BLE link: 0/18 failing ===
node scripts/test-ble-pickwritable.mjs
# expect the last line: === BLE pickWritable: 0/8 failing ===
```

Neither is a gate step — like the receipt-image and branding tests, they run in plain Node against
mock GATT objects. They cover `client/src/ble.js`, which cannot be exercised from Playwright because
Web Bluetooth needs a real adapter and a user gesture.

What they assert: every byte of a raster payload reaches the characteristic exactly once with no write
larger than the 20-byte ATT payload; a buffer-full rejection resends *that same packet* instead of
skipping it; 8 consecutive failures on one packet abort instead of spinning; `connectWithRetry`
recovers on a later attempt and calls `gatt.disconnect()` between failures (Android leaves the GATT
client mid-handshake otherwise); `bleTask` runs queued prints strictly one at a time, propagates a
rejection only to its own caller, and is not wedged by a rejected task. The last block re-seeds the
previous 160-byte / 10 ms burst policy against a 200-byte / 3 byte-per-ms UART buffer and proves it
aborts with a half-written receipt while the paced writer delivers the whole payload.

Negative control for the pacer: set `ATT_PAYLOAD` in `client/src/ble.js` to `160` — four assertions
fail immediately (`no write exceeds the 20-byte ATT payload`, the tail-length check, and both
retry-count checks). Drop the `queueTail` chaining in `bleTask` and the ordering assertion fails with
an interleaved `a:start,b:start,b:end,a:end`.

Acceptance for the Honor Pad 9 report is still on-device (see `RESTAURANT_POS_JOURNEY_MY.md` 🚧-၂):
screen-off → wake must walk the badge through "ပြန်ချိတ်နေသည်…" back to "ချိတ်ဆက်ပြီး", one long bill
must print whole, and a simultaneous receipt + kitchen ticket must come out as two clean receipts.

### 5.13 Alcohol warning text (owner-editable)

`receipt_alcohol_note` is the one settings key that owns the line printed under the total when a bill
contains liquor. It is *not* the `footer` field — the footer is free-form shop text and always prints;
this line only prints on bills that actually contain an alcohol item.

Resolution is identical in `client/src/receipt.js` (`readReceiptOptions`) and
`server/services/printer.js` (`receiptOptions`): a key that has never been saved falls back to
`ALCOHOL_NOTE` / `DEFAULT_ALCOHOL_NOTE` (the same Burmese sentence, byte-identical — keep them in
sync, `scripts/verify-printer-studio.mjs` compares the downloaded sample against the server's own
`GET /api/print/test` text for the same draft options), a saved value is used verbatim after
`trim()`, and an empty or whitespace-only value
suppresses the line. Never collapse the `== null` test into `||`, or clearing the field would silently
restore the statutory wording; the unit test has an assertion that fails if you do.

Five surfaces read it: the on-screen `Receipt.jsx` (also the browser print route), the BLE raster
model in `receiptRaster.js`, the client sample text (`buildSampleText` → the download), and the two
server ESC/POS builders. Owner-typed wording is *data*, so it is passed through `t()` unchanged rather
than treated as a translation key — only the default string has `EN` / `ZH` entries.

```bash
node scripts/test-receipt-image.mjs
# expect the last line: === RECEIPT IMAGE: 0/28 failing ===
node scripts/verify-printer-studio.mjs
# look for the two PS lines mentioning "alcohol note"
```

---

### 5.14 Shop phone on the receipt (`receipt_show_phone`)

The sixth `receipt_show_*` flag. Same coercion as the other five (`bool(value, true)`) in both
`client/src/receipt.js` and `server/services/printer.js`: never saved → the number prints (existing
shops unchanged), `'false'` → hidden.

It is the only detail-template flag: the `Tel: …` / `☎ …` line lives inside the `!compact` header
block, so compact already hides it whatever the flag says. `TPL_TOGGLES` therefore carries a fourth
element (`true` = detail-only) and `SettingsPrinterPanes.jsx` renders that row with the `off` class and
an inert switch in compact, exactly like the auto-print row does in browser mode. `rowSummary('tpl')`
skips inert flags so the strip never claims a line will print that cannot — compact reads `n/6`.

Two traps: add the key to `TEST_OPTION_KEYS` in `server/routes/settings.js` or a draft toggle never
reaches the print request and the server text disagrees with the downloaded sample (the studio probe
fails), and `phone` itself must stay in that set — the flag only gates the line, the number
comes from the shop settings.

Both guards are live, re-measured after §5.15 moved the network wire to a raster image: dropping
`'receipt_show_phone'` from `TEST_OPTION_KEYS` makes the run report
`… hides the number on screen, download and server text :: screen=false dl=false srv=true` and breaks the
parity line as well (`dl=1060 srv=1092` — the `Tel:` line the server still emits), ending the whole
studio run at `=== PRINTER STUDIO: 2/48 failing ===` with exit code 1.

```bash
node scripts/verify-printer-studio.mjs
# look for the two PS lines mentioning "shop-phone"; the tpl row probe now expects 6 switches and 3/6
```

---

### 5.15 Network (LAN) printers take the raster image too (optional `raster` body field)

A LAN ESC/POS printer has the same problem Bluetooth has — the firmware holds no Myanmar glyph, so the
old raw-TCP text payload printed the Latin digits and boxes for the Burmese words. Network mode now ships
the identical `GS v 0` image the browser draws for Bluetooth, and the server became a byte relay.

- `client/src/receiptImage.js` exports `printReceiptViaNetwork({ url, body, order, settings, t, kind, ticket })`
  — canvas → `bitmapToEscpos` → base64 → `POST` with `{ ...body, raster }`. One function serves the paid
  receipt, the kitchen ticket and the studio sample, which is why `url` and `body` stay at the call site.
- `server/services/printer.js` gained `decodeRaster(raster)`: a capped (6 MB base64) decode that requires the
  `ESC @` magic, and `runPrinter(text, raster)` writes those bytes to `printer_host:printer_port`. A malformed
  raster throws **before** the socket opens, so garbage never reaches the printer. Only a request that carries
  no `raster` at all (an older cached client) still falls back to the text bytes.
- The three existing routes — `/api/print/receipt/:id`, `/api/print/kitchen/:id`, `/api/print/test` — take the
  optional field. No new endpoint, so `PERMISSION_MODULES` / `pathToModule` and the RBAC table stay untouched.

Measured by the studio probe: an A4 sample arrives on the TCP socket as **118,289 bytes** — `ESC @`, 7
`GS v 0` blocks of 576 dots (72 bytes/row) × 1,642 rows carrying 61,814 black dots, feed lines, `GS V 0` —
byte-identical to the base64 in the request body, and with no `Order #` text left on the wire. Turning the
draft shop-phone flag back on grows the same image to 1,686 rows, which is what proves the picture follows
the settings rather than being a fixed bitmap.

Windows mode keeps the text path on purpose: the OS driver has Myanmar fonts already, and rasterising there
would throw away the driver's own page handling.

```bash
node scripts/verify-printer-studio.mjs
# the PS lines about "raster on the wire", "not receipt text bytes", "relays … byte for byte" and
# "malformed raster" — a bad raster answers 400 and opens no printer socket at all
```

---

## 6. Where things live when you change a screen

| Task | Files |
|---|---|
| Add / rename a sidebar page | `client/src/nav.js` (`NAV`, `NAV_GROUPS`, `SETTINGS_LINKS`, `NAV_TO_MODULE`, `OWNER_DEFAULT_ONLY`) + lazy import & `switch` case in `client/src/App.jsx`. A new key must be placed in **exactly one** `NAV_GROUPS` entry — the dev-only guard in `nav.js` throws on an unknown key, a key in two groups, a key in none, or a group with fewer than three / more than five rows |
| Page implementation | `client/src/screens/<Page>.jsx` (one job per screen — keep it lazily loaded so it becomes its own chunk) |
| Grant / change what a role may open | `server/services/permissions.js` (`PERMISSION_MODULES`, `DEFAULT_ROLE_PERMISSIONS`, `pathToModule`, `STRICT_OWNER_ONLY`) + the screen `client/src/screens/SettingsRoles.jsx` |
| Translation | `client/src/i18n.jsx` — every new Burmese source string needs an `EN` and `ZH` entry; `MY` maps to natural Burmese or falls back to the key. Pick a **unique** source string: these are object literals, so a repeated key silently overrides every screen that uses it (and esbuild only warns, the build still succeeds). Six `EN` keys collided before the current pass — five with *different* values, which is why the cart `−` button read `Qty reduced` and the staff-edit modal title read `Staff edited`. Audit rows label themselves through `ACTION_LABEL` in `client/src/screens/AuditLog.jsx` and share the same vocabulary as the screens, so give the log entry its own nominal Burmese (`အရေအတွက် လျှော့ချခြင်း`, `ဝန်ထမ်း အချက်အလက် ပြင်`) instead of reusing a button string. After editing this file, count keys per literal — `EN` / `ZH` / `MY` must report **0** duplicates, and every `ACTION_LABEL` value must exist in `EN` or the log leaks Burmese into English and Chinese. Reasons are keyed the same way: `audit_logs.reason` keeps the shop's own Burmese prose (the search box matches it and the owner reads it in the DB), while `reason_key` / `reason_args` let `client/src/auditReasons.js` rebuild that sentence in the viewer's language — a reason a staff member typed is data, so it is never keyed |
| Audit log reason wording | `server/services/audit-reasons.js` (`RQ` keys) → the `logAudit` call site that stores `reasonKey` / `reasonArgs` → `client/src/auditReasons.js` (one template per key) → `EN` / `ZH` entries in `client/src/i18n.jsx` |
| Shared page chrome (Modal, Field, Seg, empty state) | `client/src/components/ui.jsx` |
| Screen toolbar (search / filters / range / tools / +Add / More) | `client/src/components/DataTableToolbar.jsx` — `DataTableToolbar` (list), `ReportToolbar` (report), `ActionBar` (action-only) + chips & bottom sheets in `client/src/components/datapos.jsx` |
| Design tokens / page CSS | `client/src/datapos.css`, plus screen-specific classes reused from existing `.ps-*`, `.cmp-*`, `.po-*` families |
| Global shell CSS (full-width shell, breakpoints, semantic buttons, nav groups) | `client/src/ui-kit.css` — imported **last** in `client/src/main.jsx` so it wins over `styles.css` |
| API endpoint | `server/routes/<domain>.js` mounted in `server/index.js`; role gating in `server/middleware/auth.js` |
| Page a list without changing its JSON | `server/utils/helpers.js` (`pageParams` + `sendPaged` put `limit`/`offset`/`X-Total-Count` on the response, body shape untouched) → `client/src/api.js` (`apiWithMeta` reads the headers) → `LoadMoreBar` in `client/src/components/DataTableToolbar.jsx` (§5.8). Search belongs on the server for the same reason: `q` is handled by `/api/customers`, `/api/orders/history`, `/api/credits`, `/api/expenses`, `/api/goods-receipts` so a filter sees rows that were never loaded |
| Offline drafts / sync | `client/src/offline.js` (used by `App.jsx` and `Order.jsx`) — every stamp pairs a naive device string with its epoch and the server renders from the epoch, so a till in another zone cannot move a bill to another day (§5.9) |
| Bluetooth printer link | `client/src/ble.js` (pairing, service discovery, the reconnect watchdog, paced writes, the print queue) → `client/src/receiptImage.js` (canvas → `GS v 0` raster) → `client/src/screens/SettingsPrinter.jsx` for the badge. The link is treated as always-droppable: Android freezes the PWA renderer on screen-off and severs GATT, so `App.jsx` calls `bleResume()` on `visibilitychange` and the watchdog reconnects on a capped backoff. Keep every write inside the 20-byte mandatory-ATT payload — a larger value is fragmented by Chrome into one un-paced batch, overruns a small printer UART buffer and drops the link mid-receipt (§5.12) |
| Alcohol warning on the receipt | `receipt_alcohol_note` — the owner edits it in the Printer studio "ဘောက်ချာ အောက်ခြေ စာသား" modal (second textarea). Resolved once in `client/src/receipt.js` `readReceiptOptions` and mirrored in `server/services/printer.js` `receiptOptions`, then read by `Receipt.jsx`, `receiptRaster.js`, `buildSampleText`, `buildReceiptText` and `buildSampleReceiptText`. Also registered in `TEST_OPTION_KEYS` (`server/routes/settings.js`), otherwise a draft test-print silently drops it (§5.13) |
| Show / hide the shop phone on the bill | `receipt_show_phone` — the sixth switch in the Printer studio "ဘောက်ချာ ပုံစံ" modal (`TPL_TOGGLES`, detail-only so it dims in compact). Same five readers as the alcohol note (§5.14) |
| Print the bill on a LAN (ESC/POS) printer | `client/src/receiptImage.js` (canvas → `GS v 0` raster → base64) → `POST /api/print/{receipt,kitchen,test}` with `raster` → `server/services/printer.js` `decodeRaster` + `runPrinter` (raw TCP to `printer_host`:`printer_port`). The Burmese survives because the printer receives an image, not code points; no `raster` field keeps the legacy text bytes, a malformed one is a 400 raised before the socket opens (§5.15) |

Rules that the verification gate enforces:
- one primary job per sidebar entry — do not re-add tabs that duplicate a chunk;
- `<h2>` equals the sidebar label in all three languages;
- RBAC stays owner ⊃ cashier ⊃ waiter, and every screen belongs to exactly one permission module
  (`NAV_TO_MODULE` on the client, `pathToModule` on the server) — the two must agree;
- keep a settings group last in `NAV_GROUPS`: `App.jsx` tags the final rendered group with
  `.nav-group-last`, and `margin-top: auto` on it is what pins the settings block to the rail bottom.
  The `system` class is an **alias** both settings groups carry (`.nav-group.system` soft panel), not
  a group key — `GROUP_KEYS` holds `system_shop` and `system_master`.
- one screen renders exactly one `.data-toolbar.qbar` row (§5.6): nothing in `.page-head`, no stacked
  toolbar rows, no `.toolbar-row.page-toolbar` / `.cmp-presets` leftovers — and the screen is listed
  in `scripts/verify-toolbars.mjs` with the right `bar` kind;
- if the screen renders a summary block, it carries `summary: true` in that same `SCREENS` list and
  drives the block from `useSummaryToggle(navKey)` + the bar's `summary` prop (§5.6);

---

## 7. Dynamic role permissions

`server/services/permissions.js` is the single source of truth: **15 modules × 4 actions**
(`PERMISSION_MODULES` × `ACTIONS` = `view / add / edit / delete`). The whole matrix is one JSON
document stored in the `settings` table under the key `role_permissions` — there is no extra table
and no migration. `DEFAULT_ROLE_PERMISSIONS` is what a reset restores, and only `cashier` /
`waiter` (`EDITABLE_ROLES`) are editable.

```
login → middleware/auth.js → canRoleAccess(role, method, reqPath)   // reqPath without the /api prefix
        ├─ ALWAYS_ALLOWED    /bootstrap, /events, /auth/me, /auth/logout   (any signed-in staff)
        ├─ STRICT_OWNER_ONLY /backup, /staff*, /role-permissions*          (never delegatable)
        ├─ pathToModule(path, method) → module + action → granted? 200 : 403
        └─ unmapped path → fail-open (as before)
```

Behaviour worth knowing before you touch it:

- **Owner is absolute.** `role === 'owner'` bypasses the matrix; the screen cannot downgrade Owner.
- **Defaults are stricter than the old deny-list.** Cashier starts without `reports`, `analytics`
  (compare / costs / performance), `audit` and `settings`; Waiter starts at `tables` + `kitchen`
  only. So after this release an existing cashier will see 403 on Reports until the Owner grants it.
- **Editing the matrix is Owner-only and atomic**: `GET /api/role-permissions` returns
  `{ modules, defaults, permissions }` (the screen renders from it), `PUT /api/role-permissions`
  takes `{ permissions: <matrix> }`, `POST /api/role-permissions/reset` restores defaults.
  `PATCH /api/settings` strips `role_permissions`, so the generic settings screen can never
  rewrite it by accident. Every write is audited as `settings_edit`.
- **Paid bills have their own authority gate** (`billAuthority` in `server/routes/orders.js`):
  amending (`POST /api/orders/:id/amend`) or voiding (`POST /api/orders/:id/void`) a settled bill
  needs exactly one of — the owner themselves, a role granted `sales.edit` / `sales.delete` in the
  matrix, or the owner PIN typed at confirm time (a wrong PIN is a plain 403). A grant never skips
  the PIN for an over-ceiling discount: `approveDiscount` still rules. The client shows both
  controls only in the receipt-modal footer (DailySales); a cashier without the grant sees a shield
  icon and gets the PIN row. Every amend/void is audited and names the approver.
  The amend contract: body `{ items: [{ id, qty }], discount, payments: [{ method, amount,
  tendered? }], reason, ownerPin? }` (payments default to the stored `tendered`, so an untouched
  cash row replays the same change), replays settlement through `payOrderTx` keeping the original
  `closed_at`, refuses credit-repaid bills, and returns `{ ok, total, discount, change_amount,
  closed_at }`.
- **Cart rows merge; splits carve by quantity.** `POST /api/orders/:id/items` folds a tap into an
  existing row when item + name + price + note + the whole modifier set match (`addOrderItemTx`,
  and only `status: 'new'` / stock-not-deducted lines merge — the key mirrors the offline draft
  merge in `client/src/offline.js`). `POST /api/orders/:id/split` moves `{ items: [{ id, qty }] }`:
  `qty: null` moves the whole row (`itemIds` still works), a partial `qty` is only accepted on an
  untouched line, and the Order screen's split mode exposes a per-row quantity stepper that shows
  what stays on the original bill.
- **The client mirrors the server.** `/api/bootstrap` returns the matrix as `role_permissions`;
  `keyAllowed()` / `navFor()` in `client/src/nav.js` filter the sidebar and the menu sheet, and the
  guard in `App.jsx` bounces a revoked screen back to `tables`. Screens whose
  endpoint is in `STRICT_OWNER_ONLY` are pinned in `OWNER_ONLY_KEYS` and never appear for other roles.
- **Sidebar grouping is a separate taxonomy from the server's.** `NAV_GROUPS` (nine groups, 35 keys,
  three to five rows each) only decides rail order and headers; `PERMISSION_MODULES[].group` in
  `server/services/permissions.js` is the permissions-screen grouping and must not be coupled to it.
  `groupItems()` is the single builder behind the rail, the drawer and `MenuSheet`, and it filters
  empty groups out — so a Cashier with nothing granted in `ဘဏ္ဍာရေး အစီရင်ခံစာ` never sees that header.
  The nine settings links are **flat rows** inside `system_shop` / `system_master`: the old
  `settings` parent entry was removed from `NAV`, so `findNav('settings')` resolves
  `SETTINGS_LINKS[0]` and the sidebar label, `<h2>` and `.pt-full` all read `ဆိုင် အချက်အလက်`
  from one source string. `isActive(view, key)` is a plain equality (plus `order` → `tables`),
  which is what keeps exactly one row plated.
- **Fail-open families** are `/api/order-items/*`, `/api/print/*`, `/api/sync/order` (plus any route
  nobody mapped). They were equally open under the previous model; if you need to gate one, add the
  rule to `pathToModule` *and* a case to `scripts/verify-roles.mjs`.
- **UI kit layer**: `client/src/ui-kit.css` (imported last in `main.jsx`) owns the full-width
  borderless shell, the three breakpoints (phone ≤ 720, tablet 721–1024, desktop ≥ 1025), the
  semantic button palette (`.btn-add/.btn-edit/.btn-warn/.btn-export/.btn-danger`), collapsible
  `.nav-cap-btn` group headers and every `.roles-*` / `.perm-toggle` / `.perm-pill` class on the
  permissions screen. The desktop sidebar is an exclusive accordion: `App.jsx` keeps one
  `openGroup` key in `localStorage.pos_nav_group` (the old `pos_nav_groups` map is removed on boot),
  the group owning the active route opens on navigation and on load, and `sideCollapsed ||` in the
  open predicate is deliberate — the 76 px rail must still expose every page as an icon, so never
  turn it into "only one group mounted".
- The **phone drawer is deliberately not exclusive**: `narrow` (`matchMedia('(max-width: 980px)')`)
  switches `isGroupOpen` to `!navFolded.has(g.key)`, so all nine groups render their rows at once and
  a header tap only folds that one group in memory (`navFolded` is a `Set`, never persisted, and is
  cleared when the drawer opens and on navigation). `openGroup` keeps following the route anyway so
  rotating back to desktop restores the right plate. Each group also carries `is-current` (it owns the
  active route) and the last `@media (max-width: 980px)` block in `styles.css` uses it to keep exactly
  one accent plate — nine accented cards read as noise. Keep that block **after** the desktop rules:
  it wins ties by order, and moving it above them silently re-tints every header.
- **Row height lives in a cascade, not one rule.** `styles.css` carries ~40 `.nav-btn` `min-height`
  declarations from the stacked SIDEBAR v2–v5 passes, so the *last* matching one wins and a
  breakpoint-sized tweak elsewhere does nothing. The eleven `.nav-group.system .nav-btn` overrides
  (23–38 px) were deleted rather than retuned — they existed to squeeze the old nested flyout and only
  fought the base row height once the settings rows became top-level. Effective desktop rows are
  40 px, 37 px at `max-height: 880px`, 30 px at `max-height: 780px`, 40 px in the phone drawer.

---

## 8. Realtime + service worker notes

- `services/sse.js` keeps the client lists; `App.jsx` opens `EventSource('/api/events?token=…')`
  and refreshes kitchen/dashboard on each message.
- Responses for `/api/events` set `X-Accel-Buffering: no` (plus `Cache-Control: no-cache`) so
  the Hostinger edge does not buffer the stream. Removing that header silently breaks live updates.
- `client/public/sw.js` uses a versioned cache name (`pos-vN`), network-first for
  `/index.html` and cache-first for hashed assets. Bump the cache version when the shell changes;
  hashed chunk names handle normal releases.

---

## 9. Deploy (Hostinger Web App)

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

### 9.1 Production checklist — timezone and reverse proxy

Every daily cutoff in SQL is `date(..., 'localtime')`, which follows the **process** timezone, so a
UTC box rolls the ledger over at 06:30 Myanmar time and the day's reports split in two.

`server/db.js` now settles this before the database opens: when `TZ` is absent it sets
`TZ=Asia/Yangon`, because the Hostinger entry file runs `node server/index.js` straight and never
reaches `npm start`, so `--env-file-if-exists=.env` does not execute. An explicit `TZ` from the panel,
systemd unit or shell **still wins** — the fallback never overrides an operator's choice, it only covers
the "nobody set anything" case. Set it in the panel anyway: environment variables there are part of the
**deployment settings**, so a `git push` alone does not apply a new value — add `TZ=Asia/Yangon`, then run
**Redeploy** (Dashboard → Deployments → Redeploy). A bare *Restart* only recycles the old build's
environment — the app comes back with `uptime` reset and `tzOffsetMinutes` still `0`, which is what makes
the wrong path look like it worked.

```bash
# 1. pin the zone where the process is started (systemd unit shown; Docker: TZ in Environment/ENV)
sudo systemctl edit pos                        # [Service] Environment=TZ=Asia/Yangon
sudo timedatectl set-timezone Asia/Yangon      # optional: makes the whole host Yangon
sudo systemctl restart pos

# 2. prove it — both clocks must read 390 and agree
curl -s https://<host>/api/health
# {"ok":true,"db":"up","uptime":12,"timezone":"Asia/Yangon","tzOffsetMinutes":390,
#  "sqliteTzOffsetMinutes":390,"tzConsistent":true}
```

`tzOffsetMinutes` is what Node's ICU reports; `sqliteTzOffsetMinutes` asks the engine that actually
writes the rows (`datetime('now','localtime')` vs `datetime('now')`). A slim image without
`/usr/share/zoneinfo` can pass the first and fail the second, so **alert on `tzConsistent === false` or
`tzOffsetMinutes !== 390`**, not on the offset alone — waiting for a "today" that looks empty is the
slow way to find this.

If the zone is wrong the server prints one line at boot —
`[tz] process timezone is UTC (UTC+0) — daily cutoffs will not match Myanmar midnight. Start with TZ=Asia/Yangon`
— and when only SQLite is broken it prints
`[tz] Node sees UTC+6.5 but SQLite reports 0 — rows are written in the SQLite zone, so daily cutoffs stay wrong. Install tzdata or set TZ to a fixed offset (TZ='<-0630>+6:30')`.
Both branches, the no-`TZ` fallback and the "operator value wins" rule are asserted locally by
`node scripts/verify-tz.mjs` (§5.9) — you do not need a deploy to check the clock.

Nginx must allow the dish-photo body (the client sends a base64 data URL up to ~1.5 MB):

```nginx
client_max_body_size 10m;      # 413 on POST /api/upload/image otherwise
proxy_read_timeout 120s;       # /api/events (SSE) needs a long, unbuffered read
proxy_buffering off;           # plus X-Accel-Buffering: no from the app (§8)
```

Then `curl -s -o /dev/null -w '%{http_code}' -X POST -H 'Content-Type: application/json' \
--data-binary @1mb.json https://<host>/api/upload/image` should not be `413`, and a dish photo must
survive a reload.

---

### 9.2 Two instances — the shop till and the public showcase

| | shop | showcase |
|---|---|---|
| URL | `sitawgyi.dataitm.com` | `restaurant.dataitm.com` |
| purpose | the till the counter actually uses | strangers evaluating the software |
| `POS_DATA_DIR` | `…/pos-sitawgyi-data` | `…/pos-demo-data` |
| `POS_DEMO` | **unset** | `1` |
| seeded demo ledger | wiped by `purge-demo.mjs` (§4) | **kept** — it is the content |
| `reset-demo.mjs` | never | nightly cron |

Both are the **same code from `main`** — no demo branch, no demo build. Two branches drift after about a
week (a fix reaches one box and the other keeps showing the bug), and every gate in §5 assumes one
codebase. The only difference between the two deployments is environment variables and which data
directory they point at.

Order that keeps the data honest:

1. New Web App for the shop with its own `POS_DATA_DIR`; set `TZ=Asia/Yangon` in the panel and use
   **Redeploy**, not Restart (§9.1).
2. Boot it once, change the owner PIN, enter the real menu/tables, stop it, then
   `node scripts/purge-demo.mjs --data-dir=<shop data dir> --customers --yes`. The purge belongs to the
   **shop** box: a fresh database seeds demo staff, dishes, tables and members, and those must not be
   what the counter sells against.
3. On the showcase box, make the demo data look lived-in, then `node scripts/reset-demo.mjs --save --yes`
   and schedule the restore: `0 4 * * * node …/scripts/reset-demo.mjs --data-dir=… --yes` (04:00 Myanmar
   time is mid-closure). The guard freezes master-data damage, the cron cleans what freezing deliberately
   allows — bills, expenses, audit rows. A restore needs every SQLite connection closed, so that crontab
   belongs to the VPS/PM2 box (wrap it in `pm2 stop … && … && pm2 start …`); on a Hostinger Web App the
   panel cannot be stopped from cron, so do it by hand weekly — Stop, `--yes`, Start. See DEPLOY §2.1.5.
4. **Never copy the shop's `pos.db` or `uploads/` to the showcase.** That is the one mistake the tooling
   cannot undo: customer phone numbers, supplier terms and daily takings become public. The demo shows
   seeded fictional dishes; that is enough for a prospect to judge the product.

`POS_DEMO=1` alone does not make an instance safe — it only freezes writes. Check `GET /api/health`
returns `{"demo":true}` after the panel change, because a *Restart* recycles the old build environment
and would leave it `false` while you believe the demo is locked down.

---

## 10. Known leftovers / notes for the next operator

- The DB in this zip is absent by design — a fresh `POS_DATA_DIR` seeds demo staff/menu. Copy
  the real `pos.db` + `uploads/` when migrating a live shop, and take a backup first.
- **Before the shop goes live for real**, the seeded demo ledger (test bills, PO/GRN/stock history,
  expenses, audit rows) is wiped by `node scripts/purge-demo.mjs` — dry run first, then
  `--yes` against the stopped server's data dir (§4). This is a **shop-instance** step only: on the
  showcase box the same rows are the demonstration (§9.2), so purge it there and the next visitor sees
  an empty restaurant. Run it after the timezone fix is deployed:
  those rows were stamped while the process still ran in UTC, so their daily cutoffs sit 6½ hours off
  and reports split a bill across two days until they are gone.
- The showcase box needs its nightly `reset-demo.mjs` cron (§9.2) **and** the assumption that anything a
  visitor types there is public. If a real bill ever lands in the demo database, it is readable by anyone
  who guesses a PIN — restore the snapshot and treat that data as disclosed.
- Historical one-off verification scripts (`verify-bar*.mjs`, `verify-login.mjs`,
  `verify-pay.mjs`, `verify-peek.mjs`, `verify-badge.mjs`) are kept for regression reference;
  the release gate is **`npm run gate`** (§5.0) — build, `smoke`, `smoke-offline`, `verify-tz`,
  `verify-demo`,
  `verify-nav`, `verify-roles`, `verify-toolbars`, `verify-overflow`, `verify-image-upload`,
  `verify-pagination`, all against one
  throwaway DB + server.
- **First deploy after Dynamic Role Permissions**: real staff keep their old PINs but a Cashier who
  used to open Reports / Analytics / Audit will now get 403 until the Owner grants those modules on
  Settings → ရာထူး ခွင့်ပြုချက်များ (the စိတ်ချရသော ကောင်တာ preset is the usual starting point).
  Do this from the Owner account, not by editing the DB.
- Product categories/units master data is intentionally split from `Inventory`; both pages read
  `/api/product-categories` and `/api/product-units` (rename cascades to products automatically,
  deletion is blocked while a name is still in use).
- **Sidebar dead CSS is fully gone from `styles.css`.** The flat settings rewrite deleted the `.nav-sub*`
  markup from the client, and two dedicated CSS passes then removed every rule that targeted a class the
  client no longer renders: all 34 `.nav-sub*` rules, then 32 bare `.nav-cap` rules and 7 `.nav-chev`
  rules — the group header renders `nav-cap-btn` / `nav-cap-chev` only, and the old row chevron is gone.
  `styles.css` is 8632 → 8523 lines and 299,507 → 293,816 bytes, and
  `grep -cP '\.nav-cap(?![\w-])|\.nav-sub|\.nav-chev' client/src/styles.css` must stay **0**. Ship such a
  removal on its own: a depth-aware line-range cut that deletes a rule only when **every** selector in its
  list is dead and strips a single selector when the list is mixed (the rail-collapse `display:none` list
  and the `:where()` focus-visible list were the mixed ones), then `npm run gate`.
- **Audit reasons are keyed, not re-worded.** The reason column used to print the server's Burmese
  prose in every language. Migration `007_audit_reason_keys.sql` adds `reason_key` + `reason_args`
  beside `reason`, `server/services/audit-reasons.js` names the **22** keys, and
  `client/src/auditReasons.js` rebuilds each sentence from them (`AuditLog.jsx` uses `auditReason()`
  for both the table and the CSV). Rules to keep: a key with no client template, a row from before
  the migration, or unparseable args all fall back to the stored prose; `reason` itself never changes,
  because `/api/audit-logs?q=` matches it; a reason a staff member typed (`order_void`, `paid_void`,
  `credit_unpay`, a cancelled kitchen line, an inventory note) is data and stays raw. Two renderings
  changed on purpose: `audit.credit_repaid` now shows the shop's payment label instead of the raw
  code (`(kbzpay)` → `· KBZPay (KPay QR)`) and `audit.bill_voided` maps refund rows through
  `METHOD_KEY`, so English reads `Refunded: Cash 3,150` instead of `ငွေသား (Cash) 3,150`.
  Still Burmese in English/Chinese, because they are data columns rather than reasons:
  bulk `item_name` values (`5 ခု`, `3 မျိုး`) and the settings row's `ဆက်တင်`.
- **The showcase box reports `demo:false`.** `restaurant.dataitm.com` should answer
  `{"demo":true}` per §9.2; both live instances currently answer `false`, so `POS_DEMO` is missing or
  was added without a **Redeploy** (a Restart reuses the old environment). This is a panel setting,
  not code — check hPanel → Environment Variables, then Redeploy and re-read `/api/health`.
