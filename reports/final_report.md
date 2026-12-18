# Restaurant POS — Final Go-Live Report

Phase 6: WAL-safe backup, disaster-recovery drill and production sign-off.
Role performed: production SRE + shop owner. All drills ran inside an isolated temp rig
(`%TEMP%/pos-p6`, since deleted). Commit: `cc4cb89` — `phase-6: wal-safe backup, restore drill & final sign-off`.

## Summary / 摘要

The backup route was silently unsafe: it copied the live `pos.db` file while the database ran in
WAL mode, so the newest committed bills could still be sitting in `pos.db-wal` and never reach the
download. Proven with a negative control — a fresh order, payment and expense written right before
`GET /api/backup` were **missing from the download** (5 failing assertions on the pre-fix code).
After switching to `VACUUM INTO`, the same scenario passes 14/14, and a full disaster-recovery
drill reproduces every row of 23 tables byte-for-byte after a restore.

| Area / 领域 | Result / 结果 |
|---|---|
| WAL snapshot correctness (with negative control) | 14/14 pass, pre-fix 5 fail |
| RBAC on `/api/backup` + daily backup file | 11/11 pass |
| DR drill A — record realistic trading writes | 11/11 pass |
| DR drill B — disaster + restore into temp dir | 8/8 pass |
| DR drill C — post-restore API + content match | 11/11 pass |
| Health probe under an exclusive write lock | 503 while locked, 200 after |
| Settings backup UI (Playwright, 12 combos x 11 checks) | 132/132 pass |
| UI negative controls | 8/8 pass |
| Revoked-session control | 6/6 pass |
| `npm run build` / `npm run smoke` | green / green |
| Dev DB `data/pos.db` | untouched (order #9 open, 6,500; shift #1 unclosed) |

## Bugs found and fixed / 已发现并修复的问题

1. **`server/db.js`** — new `createSnapshot()` / `removeSnapshot()`. `PRAGMA wal_checkpoint(TRUNCATE)`
   returns quietly with `busy=1` when another connection holds an older read snapshot, so frames after
   that point never reach the main file. `VACUUM INTO` reads the newest committed state through the WAL
   and writes one self-contained file (already `journal_mode=delete`, so no sidecar is ever needed to
   restore it). The snapshot is opened read-only and checked with `PRAGMA integrity_check` before use.
2. **`server/routes/settings.js` — `GET /api/backup`** — now streams a verified snapshot instead of the
   live file, sets `Cache-Control: no-store`, and cleans the temp file up on `finish`, `close` **and**
   the download error callback (previously an aborted transfer left a full sales ledger on disk).
3. **`server/routes/settings.js` — snapshot filename** — `res.download()` rejects path segments that
   begin with `.`, so a dotfile-named snapshot returned `404 Not Found` instead of the backup. The
   snapshot is now named `pos-snapshot-<tag>-<pid>-<ts>.db`.
4. **`server/routes/settings.js` — `dailyBackup()`** — the hourly tick was guarded by
   `if (!fs.existsSync(file))`, so each day's file was written **once** (around opening time) and never
   refreshed: a till PC that died at 18:00 had no usable backup for the whole trading day. Every tick now
   rewrites the day's snapshot, and it is written via `createSnapshot()` instead of
   `wal_checkpoint(TRUNCATE)` + a raw copy of the live file.
5. **`server/routes/settings.js` — `GET /api/health`** — answered `{ok:true}` without touching SQLite,
   so monitoring reported a healthy till that could not save a single bill. It now takes the write lock
   with `BEGIN IMMEDIATE` + `ROLLBACK` (changes nothing) and answers `503` when the ledger is stuck.
6. **`client/src/screens/Settings.jsx` — `downloadBackup()`** — the button is now an authenticated
   `fetch` + Blob download: Bearer header, `no-store`, a busy/disabled state, an early reject when the
   body is too small to be a ledger, the server's Burmese error message surfaced as a toast, and the
   object URL released after the click.
7. **`client/src/i18n.jsx`** — the backup note now tells the owner that menu photos live only in
   `uploads/` and must be copied alongside the `.db` (Burmese, English, Chinese), plus a new
   `Backup ဖိုင် မပြည့်စုံပါ` key for the truncated-download case.

## Verification detail / 验证细节

- **Backup correctness** — a brand-new order, its payment and an expense were written immediately
  before `GET /api/backup` with no restart and no manual checkpoint; all three appear in the download,
  which passes `PRAGMA integrity_check` and is a standalone file with no `-wal`/`-shm` sidecar.
- **Response contract** — `Content-Disposition: attachment; filename="pos-backup-YYYY-MM-DD.db"`,
  `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `Content-Type: application/octet-stream`.
- **RBAC** — unauthenticated `401`, Cashier `403`, Waiter `403`, simulated Kitchen role `403`
  (deny-by-default), Owner `200` with real SQLite bytes.
- **DR drill** — 23 tables fingerprinted (row counts + rowid-ordered row hashes) before the disaster,
  compared with the downloaded backup, then restored into a fresh temp data dir after deleting stale
  sidecars: content identical, `integrity_check` ok, re-login works, and every endpoint
  (`/api/bootstrap`, `/api/orders/:id`, `/api/reports/*`, `/api/analytics/*`, `/api/audit-logs`,
  `/api/inventory`, `/api/expenses`, `/api/tables`, `/api/staff`) returns 200 JSON with zero errors.
  The open shift and the audit trail survived the restore. Sessions are excluded from strict equality
  because re-login legitimately adds rows.
- **Health negative control** — with the DB held in `BEGIN EXCLUSIVE`: `IDLE 200 {"ok":true,"db":"up"}`
  → `LOCKED 503 {"ok":false,...} (5504ms)` → `AFTER 200`.
- **UI sweep** — Desktop `1280x800` and Mobile `390x844` x Light/Dark x မြန်မာ/English/中文. Each combo
  navigates like a real owner (bottom-sheet tile on phone), clicks the button, and asserts: one backup
  button, localized label, `uploads` warning rendered, `scrollWidth == innerWidth` (no horizontal
  overflow — 390 vs 390), correct `lang` attribute and theme, a download event whose saved file is
  425,984 bytes starting with `SQLite format 3`, a `Bearer` header on `/api/backup`, a localized success
  toast, zero console errors and zero 4xx/5xx responses. Screenshots were taken in the temp rig only.
- **UI negative controls** — a raw unauthenticated `/api/backup` link returns `401` (so a plain
  `<a href>` would have been broken), the DOM contains no `a[href*=backup]`, the button is a
  138x55 tap target, a forged `pos_auth` token gets every ledger API refused and downloads nothing,
  and a session revoked *while Settings is open* produces no file plus the Burmese toast
  `ပြန်လည် ဝင်ရောက်ပါ`.

## Notes outside the Phase 6 file scope / 超出本次改动范围的说明

- Bare `/health` is answered by the SPA fallback as HTML `200` (`server/index.js` SPA catch-all).
  Monitors must target **`/api/health`**, or they will report an unconscious till as healthy.
- `/api/health` can block up to the 5 s `busy_timeout` when the ledger is locked — set any monitor
  timeout to **10 s or more** to avoid restart storms.
- Backups already sitting in `backups/` that were created before this commit are WAL-flagged copies;
  delete and re-take them after deploy.
- SSE (`/api/events`) authenticates with `?token=` because `EventSource` cannot send headers;
  `handleEvents` validates it properly, but nginx access logs should not record `$request_uri`
  for that path.
- The app hydrates its shell from `localStorage.pos_auth`; a hand-forged entry renders the chrome but
  every ledger call is refused (`401`) and no file downloads. Cosmetic, pre-existing, not a data leak.
- One pre-existing Burmese `console.log` remains in `server/db.js:327` (credit re-split migration log).
  Phase 6 added no debug logging.

## VPS / production go-live checklist / 上线检查清单

1. Node **>= 22.13.0** (`package.json` engines; `node:sqlite` is not available below that).
2. Environment: `PORT`, `POS_DATA_DIR` (persistent disk, same path on every boot), `POS_BACKUP_DIR`
   (a **different volume or object storage target** from the data dir if possible).
3. `POS_TRUST_PROXY=1` behind nginx/Caddy so rate limiting and audit rows see the real client IP.
4. TLS + **HSTS** terminated at the reverse proxy/hoster (e.g. `strict-transport-security:
   max-age=31536000; includeSubDomains`), HTTP/2, and `proxy_buffering off` for `/api/events`.
   Note: `server/index.js:55` already emits HSTS and `X-Frame-Options`/CSP itself, but only when it can
   see the request as HTTPS — which requires `POS_TRUST_PROXY=1` plus `X-Forwarded-Proto: https` from
   nginx, otherwise the header is silently skipped.
5. `npm ci && npm run build`, then `npm run start`; systemd with `Restart=always`.
6. Health check on `/api/health` with a >= 10 s timeout; alert on `503`.
7. Nightly copy of **both** `<POS_DATA_DIR>/pos.db*` snapshots (use the in-app download or
   `backups/pos-YYYY-MM-DD.db`) **and `<POS_DATA_DIR>/uploads/`** — menu photos are not inside the `.db`.
   Keep at least 30 days, plus one copy off the VPS.
8. Before cutover, run one restore drill on the production host and diff row counts, exactly as
   drill A/B/C did here.
9. `.env`/secrets never committed; `data/`, `backups/`, `dist/`, `*.log` stay gitignored.
10. Sign-off gate: `npm run build` + `npm run smoke` green on the deployed SHA.

## Git status / 提交状态

- Committed: `cc4cb89 phase-6: wal-safe backup, restore drill & final sign-off`
  (`server/db.js`, `server/routes/settings.js`, `client/src/screens/Settings.jsx`, `client/src/i18n.jsx`;
  +96 / -16 across 4 files).
- Working tree clean except untracked `restaurant-pos-fixed.zip` (kept untracked on purpose) and this
  `reports/` folder.
- Nothing pushed, nothing deployed — push/deploy stays with the owner.

## 中文摘要

第六阶段（WAL 安全备份、灾备演练、上线签发）已完成，提交 `cc4cb89`，未推送、未部署。

- **核心缺陷**：备份接口此前直接复制处于 WAL 模式的 `pos.db`，最新提交的账单仍留在 `pos.db-wal` 中，
  导致下载的备份丢失最后几笔营业数据；反向对照实验中 5 项断言失败（新订单、付款、支出均未出现）。
- **修复**：`server/db.js` 新增 `createSnapshot()`，改用 `VACUUM INTO` 生成自包含单文件快照并做
  `integrity_check`；`server/routes/settings.js` 备份路由补充 `Cache-Control: no-store` 及
  finish/close/error 三处临时文件清理；修正快照文件名（`res.download` 拒绝以点开头的路径段会返回 404）；
  每日备份改为每小时刷新（原先一天只写一次，下午宕机会丢掉整个营业日）；`/api/health` 改用
  `BEGIN IMMEDIATE`+`ROLLBACK` 真实探测写锁，数据库卡死时返回 503。
- **前端**：`client/src/screens/Settings.jsx` 的备份按钮改为带 Bearer 令牌的 fetch + Blob 下载，
  增加忙碌禁用态、体积校验与错误提示；`client/src/i18n.jsx` 三语提示均已说明菜单图片只存在于
  `uploads/`，必须与 `.db` 一起备份。
- **验证结果**：WAL 正确性 14/14、RBAC 与每日备份 11/11、灾备演练 A 11/11 / B 8/8 / C 11/11、
  健康探测反向对照（锁定时 503、解锁后 200）、备份 UI 全矩阵 132/132、UI 反向对照 8/8、
  会话吊销场景 6/6；`npm run build` 与 `npm run smoke` 均通过；开发库 `data/pos.db` 未被改动
  （9 号未结账单 6,500、1 号班次仍未关闭）。
- **上线注意**：监控必须指向 `/api/health`（裸 `/health` 会被 SPA 回退成 HTML 200），超时设为 10 秒以上；
  部署前需重新生成此前旧代码产出的备份文件；反向代理需配置 `POS_TRUST_PROXY=1`、HSTS，并且
  `/api/events` 的访问日志不要记录查询串。

## Production live verification / 線上實測 (2026-12-18, `https://restaurant.dataitm.com`)

Ran against the deployed till with the owner PIN through the real UI. All artefacts (downloaded
production ledger, scripts, screenshots) were written to `%TEMP%/pos-live` and deleted afterwards —
no production data is kept in the repo.

- **Deploy fingerprint** — live HTML references `assets/index-X6riO5FO.js` + `assets/index-C-Pc0QFF.css`,
  byte-identical names to the local `npm run build` output, so the running client is this HEAD.
- **SSE fix `aacfa73` verified live** — `X-Accel-Buffering: no` clears Hostinger's edge buffering:
  `/api/events?token=…` returns `200 text/event-stream` and the first frame (`retry: 3000`) arrives
  after **50 ms**; heartbeats `: ping` arrive at **25 049 ms** and **50 048 ms**, proving the stream stays
  open instead of sitting buffered. Before the fix the same request delivered 0 bytes in 35 s.
  The browser opens its own `/api/events` stream in all 6 UI combos below.
- **Backup correctness on real trading data** — the Settings button downloaded `pos-backup-2026-12-18.db`,
  **376,832 bytes**, `SQLite format 3` magic, `PRAGMA integrity_check = ok`, `journal_mode = delete`
  (a WAL copy would have needed a `-wal` sidecar), and opening it created no sidecar. Content matches
  the live API exactly: orders **21 = open 1 + paid 3 + void 17**, expenses **1** (2026-12-05),
  menu items **45**, tables **15**, audit rows **6**, stock moves **19**, payments 3, order items 34.
  The last five paid bills (#13 261202-002 7,000 / #11 261129-001 17,500 / #7 261119-001 8,500 …) match
  the API row-for-row. Ledger reach: last paid bill `2026-12-02 04:13:41`, highest order number
  `261217-006`, so nothing after the newest open order is missing.
- **UI sweep — 102/102** — Desktop `1280x800` and phone `390x844` × မြန်မာ/English/中文 (light, dark,
  light), each logging in on the PIN keypad and navigating like an owner (bottom-sheet tile on phone):
  one backup button only with the localized label, `uploads` warning rendered, tap target ≥ 44 px
  (138×55 phone MY, 181×46 phone EN), `scrollWidth == innerWidth` (390 vs 390, 1280 vs 1280),
  correct `lang` attribute, Bearer header on `/api/backup`, a real `.db` download that passes
  `integrity_check`, localized success toast, **zero console errors and zero 4xx/5xx responses**.
- **Negative controls** — anonymous `GET /api/backup` → `401 {"error":"ပြန်လည် ဝင်ရောက်ပါ"}`; a forged
  Bearer token → `401` on all 7 ledger routes (`/api/backup`, `/api/orders`, `/api/bootstrap`,
  `/api/staff`, `/api/audit-logs`, `/api/expenses`, `/api/inventory`); a wrong PIN → `401` with no token;
  `/api/staff` returns no PIN material; the edge answers `403 Forbidden` for `/.env`, `/.env.local`,
  `/server/.env`; `/backups/pos-2026-12-18.db` and `/data/pos.db` fall through to the SPA HTML
  (`text/html`, 1,312 bytes), so neither the daily backups nor the live ledger are web-readable.
  `/api/health` → `{"ok":true,"db":"up",…}`.
- **Test-side corrections found while verifying (not app bugs)** — `/api/orders` with no `status`
  returns **open orders only** and `/api/expenses` defaults to **today**, so a naive "backup count ==
  API count" comparison under-reports. Re-run with the correct scopes (`?status=paid|void`, explicit
  `from`/`to`) gives an exact match; the second apparent failure was reading a stream whose only
  traffic is the 25 s heartbeat, fixed by a 62 s watch that caught both pings.

### Open items for the owner / 需要店主决定的事项

1. The owner PIN on the live till is `1234`. Anyone standing at the counter can sign in as owner and
   export the complete sales ledger with one button. Recommend rotating it (and the cashier/waiter
   PINs) from **ဆက်တင် → ဝန်ထမ်း**, and keeping the "download backup" step to the owner's own device.
2. The hourly in-app backup writes to `POS_BACKUP_DIR`/`<data>/backups` on the host. Without shell
   access this cannot be listed from outside (it is correctly not web-readable). Ask the hoster for
   the daily `.db` retention and copy it **off the VPS**, together with `uploads/`.
3. `POS_DATA_DIR` must live outside the auto-deploy build directory — Hostinger's Web App creates a new
   `hbuilds/versions/<id>` per push, so a data dir inside the checkout would be reset on every deploy.
4. Monitoring must target `/api/health` with a ≥ 10 s timeout (bare `/health` is the SPA fallback and
   answers `200` HTML even when SQLite is stuck).

中文小結：線上實測已通過 — SSE 修復上線後首幀 50 ms、心跳 25 s/50 s 正常送達；備份按鈕下載到
376,832 字節的獨立 `.db`（`integrity_check=ok`、`journal_mode=delete`），訂單 21（open 1 / paid 3 / void 17）、
支出 1、菜單 45、桌台 15 與線上 API 完全一致；6 種「尺寸 × 語言 × 主題」組合 102/102，無横向溢出、
無 console 錯誤、無 4xx/5xx；未授權與偽造令牌一律 401，`.env` 403，`/backups`、`/data` 只回 SPA HTML。
風險提示：店主持倉 PIN 為 `1234`，建議立即更換。

