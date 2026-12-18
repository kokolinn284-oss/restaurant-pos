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
