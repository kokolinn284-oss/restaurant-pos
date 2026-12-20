/* Restore the demo showcase database to its saved snapshot.

   A public demo (restaurant.dataitm.com) is driven by strangers. Bills, expenses and audit rows
   piling up is fine — that is what makes the screens look alive. What is not fine is the shop
   drifting into a state that no longer demonstrates anything, so the demo keeps a golden snapshot
   and this script puts it back. Run it from a nightly cron on the demo host only; it has nothing
   to do on a real till, and it refuses to guess.

   Usage:
     node scripts/reset-demo.mjs --help
     node scripts/reset-demo.mjs                       report only, exits 2 (nothing touched)
     node scripts/reset-demo.mjs --yes                 restore the golden snapshot
     node scripts/reset-demo.mjs --save --yes          make the current database the golden one
     node scripts/reset-demo.mjs --data-dir=<path> --yes

   The server must be stopped: a live WAL means unflushed pages, and overwriting the file under it
   produces a database SQLite will not open. Nothing is written without --yes, and every restore
   first copies the database it is about to replace into pos.pre-reset-<stamp>.db (3 kept).

   This script only copies files. It never runs a migration, never deletes a table, and never
   touches data/uploads — demo dish photos accumulate and are pruned by hand if they ever matter.
*/
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const argv = process.argv.slice(2);

const GOLDEN = 'pos.demo-golden.db';
const KEEP_COPIES = 3;

const USAGE = `reset-demo.mjs — snapshot and restore the demo showcase database

  node scripts/reset-demo.mjs --help                 this text
  node scripts/reset-demo.mjs                        report golden vs live, exits 2
  node scripts/reset-demo.mjs --yes                  restore golden over pos.db
  node scripts/reset-demo.mjs --save --yes           save current pos.db as the golden snapshot
  node scripts/reset-demo.mjs --yes --keep=<n>       pre-restore copies to keep (default ${KEEP_COPIES})
  node scripts/reset-demo.mjs --data-dir=<path> --yes

Database resolution matches the app: --data-dir, else POS_DATA_DIR, else <cwd>/data; the file is
always pos.db inside it. Stop the server first — a non-empty WAL aborts the run.
A restore always writes pos.pre-reset-<stamp>.db beside the database before replacing it.`;

const fail = (message) => { console.error(`\nABORT — ${message}`); process.exit(1); };

for (const a of argv) {
  const ok = a === '--yes' || a === '--help' || a === '-h' || a === '--save'
    || a.startsWith('--data-dir=') || a.startsWith('--keep=');
  if (!ok) fail(`unknown option "${a}" — run node scripts/reset-demo.mjs --help`);
}
if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }

const YES = argv.includes('--yes');
const SAVE = argv.includes('--save');

const override = argv.find(a => a.startsWith('--data-dir='))?.slice('--data-dir='.length).trim();
if (argv.some(a => a.startsWith('--data-dir=')) && !override) fail('--data-dir= needs a path');
const keepArg = argv.find(a => a.startsWith('--keep='))?.slice('--keep='.length);
const KEEP = keepArg === undefined ? KEEP_COPIES : Number(keepArg);
if (!Number.isInteger(KEEP) || KEEP < 0) fail('--keep= needs a whole number of files to keep');

const source = override ? '--data-dir' : (process.env.POS_DATA_DIR ? 'POS_DATA_DIR' : 'default <cwd>/data');
const DATA_DIR = path.resolve(override || process.env.POS_DATA_DIR || path.resolve(process.cwd(), 'data'));
const DB_PATH = path.join(DATA_DIR, 'pos.db');
const GOLDEN_PATH = path.join(DATA_DIR, GOLDEN);

const stamp = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  + `-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;

/* Row counts that describe how "lived in" a database looks. Read-only, and tolerant of a golden
   snapshot taken before a table existed, so a schema upgrade never breaks the report. */
const SIGNAL_TABLES = ['orders', 'order_items', 'payments', 'stock_moves', 'expenses', 'audit_logs',
  'sessions', 'menu_items', 'staff', 'tables', 'customers', 'suppliers'];

function inspect(file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return null;
  /* A -wal already sitting beside a file means a live connection owns it. Opening such a database
     read-only is harmless, but the probe must not clean up sidecars it did not create — that is how
     a running till loses its last pages. */
  const sidecars = ['-wal', '-shm'];
  const preexisting = sidecars.filter(s => fs.existsSync(`${file}${s}`));
  let handle;
  try {
    handle = new DatabaseSync(file, { readOnly: true });
  } catch (e) {
    return { error: `cannot open: ${e.message}`, file };
  }
  try {
    const names = new Set(handle.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).all().map(r => r.name));
    if (!names.has('staff')) return { error: 'no "staff" table — not this app\'s database', file };
    const counts = new Map();
    for (const t of SIGNAL_TABLES) {
      if (names.has(t)) counts.set(t, handle.prepare(`SELECT COUNT(*) AS c FROM "${t}"`).get().c);
    }
    return {
      file, bytes: fs.statSync(file).size, counts,
      version: handle.prepare('PRAGMA user_version').get().user_version,
      mtime: fs.statSync(file).mtime,
    };
  } catch (e) {
    return { error: `unreadable: ${e.message}`, file };
  } finally {
    try { handle.close(); } catch {}
    /* Opening a WAL-mode file can leave -wal/-shm beside it. Drop only the pair this probe made. */
    for (const s of sidecars) {
      if (preexisting.includes(s)) continue;
      try { fs.rmSync(`${file}${s}`, { force: true }); } catch {}
    }
  }
}

/* Newest-KEEP-of-a-pattern. Both branches park the file they are about to replace, and a nightly
   cron would otherwise fill the data dir with identical snapshots within a month. */
function prune(pattern, keep) {
  const matched = fs.readdirSync(DATA_DIR).filter(f => pattern.test(f)).sort();
  for (const f of matched.slice(0, Math.max(0, matched.length - keep))) {
    try { fs.unlinkSync(path.join(DATA_DIR, f)); console.log(`pruned   : ${f}`); } catch {}
  }
}

/* Parking name for "the file I am about to replace". Two restores inside the same second share a
   stamp, and aborting because the safety copy exists would be absurd — the copy is the safety. */
function freeName(prefix) {
  const stampNow = stamp(new Date());
  let name = `${prefix}-${stampNow}.db`;
  for (let n = 2; fs.existsSync(path.join(DATA_DIR, name)); n += 1) name = `${prefix}-${stampNow}-${n}.db`;
  return name;
}

const report = (label, info) => {
  if (!info) { console.log(`  ${label.padEnd(8)} — absent`); return; }
  if (info.error) { console.log(`  ${label.padEnd(8)} — ${info.error}`); return; }
  const rows = [...info.counts].map(([t, n]) => `${t}=${n}`).join(' ');
  console.log(`  ${label.padEnd(8)} ${String(info.bytes).padStart(9)} B  v${info.version}  ${info.mtime.toISOString().slice(0, 16)}  ${rows}`);
};

/* A non-empty WAL means a server is writing this file right now. Snapshotting or replacing it under
   a live connection is how a demo host ends up restoring a half-written ledger. */
if (fs.existsSync(`${DB_PATH}-wal`) && fs.statSync(`${DB_PATH}-wal`).size > 0) {
  fail(`${DB_PATH}-wal still holds pages — the server using this data dir must be stopped first.`);
}

console.log(`\nData dir : ${DATA_DIR}  (from ${source})`);
const live = inspect(DB_PATH);
const golden = inspect(GOLDEN_PATH);
console.log('\nDatabases:');
report('live', live);
report('golden', golden);

if (live?.error) fail(`live database ${DB_PATH}: ${live.error}`);
if (!live) fail(`no database at ${DB_PATH}. Start the server once, or pass --data-dir=<path>.`);
if (golden?.error) fail(`golden snapshot ${GOLDEN_PATH}: ${golden.error}`);

if (SAVE) {
  if (!YES) {
    console.log('\nDRY RUN — nothing was saved. Re-run with --yes to write the golden snapshot.');
    process.exit(2);
  }
  /* A snapshot copied out of a live WAL is half the database: the file alone misses the pages still
     sitting in the log, so the restore would come back older than whatever the till had written. */
  let handle;
  try { handle = new DatabaseSync(DB_PATH); } catch (e) { fail(`cannot open ${DB_PATH}: ${e.message}`); }
  try {
    handle.exec('PRAGMA busy_timeout = 5000;');
    handle.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const wal = `${DB_PATH}-wal`;
    if (fs.existsSync(wal) && fs.statSync(wal).size > 0) fail('the WAL still holds uncheckpointed pages — stop the server and retry.');
  } finally {
    try { handle.close(); } catch {}
  }
  const fresh = inspect(DB_PATH);
  if (fresh?.error) fail(`live database cannot be read back before snapshotting: ${fresh.error}`);
  if (fs.existsSync(GOLDEN_PATH)) {
    const parked = freeName('pos.pre-golden');
    fs.renameSync(GOLDEN_PATH, path.join(DATA_DIR, parked));
    console.log(`previous golden kept: ${parked}`);
  }
  fs.copyFileSync(DB_PATH, GOLDEN_PATH);
  for (const s of ['-wal', '-shm']) { try { fs.rmSync(`${GOLDEN_PATH}${s}`, { force: true }); } catch {} }
  prune(/^pos\.pre-golden-\d{8}-\d{6}(-\d+)?\.db$/, KEEP);
  const written = inspect(GOLDEN_PATH);
  if (written?.error) fail(`golden snapshot is not readable after writing (${written.error}) — the live database was not touched.`);
  const same = SIGNAL_TABLES.every(t => (live.counts.get(t) ?? -1) === (written.counts.get(t) ?? -1));
  console.log(`\nSaved    : ${GOLDEN_PATH} (${written.bytes} B)${same ? '' : '\nNOTE: row counts differ from the report above — something wrote during the copy.'}`);
  console.log('Run this from the demo host only, while the demo data is exactly what you want visitors to see.');
  process.exit(0);
}

if (!golden) {
  fail(`no golden snapshot at ${GOLDEN_PATH}. Create one with --save --yes once the demo data looks right.`);
}

if (!YES) {
  const drift = [...golden.counts.keys(), ...live.counts.keys()].filter(t => (live.counts.get(t) ?? 0) !== (golden.counts.get(t) ?? 0));
  console.log(`\nRestoring would change: ${drift.length ? drift.join(', ') : 'nothing (already identical)'}`);
  console.log(`Schema  : live v${live.version}, golden v${golden.version}${live.version !== golden.version ? ' — DIFFERENT, the server replays migrations after a restore' : ''}`);
  console.log('\nDRY RUN — nothing was changed. Re-run with --yes to restore the snapshot.');
  process.exit(2);
}

/* Refuse to overwrite a database another process is holding, then restore. Order matters: the
   safety copy is taken from the checkpointed file, the replace deletes pos.db plus its own WAL
   pair, and a stale -wal from the replaced database would otherwise be replayed onto the golden
   pages and corrupt them. */
let handle;
try { handle = new DatabaseSync(DB_PATH); } catch (e) { fail(`cannot open ${DB_PATH}: ${e.message}`); }
try {
  handle.exec('PRAGMA busy_timeout = 5000;');
  handle.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  if (fs.existsSync(`${DB_PATH}-wal`) && fs.statSync(`${DB_PATH}-wal`).size > 0) {
    fail('the WAL still holds uncheckpointed pages — stop the server and retry.');
  }
} finally {
  try { handle.close(); } catch {}
}

const safety = path.join(DATA_DIR, freeName('pos.pre-reset'));
fs.copyFileSync(DB_PATH, safety);
if (!fs.existsSync(safety) || fs.statSync(safety).size === 0) fail(`safety copy ${safety} is missing or empty — nothing was restored.`);

for (const s of ['-wal', '-shm']) { try { fs.rmSync(`${DB_PATH}${s}`, { force: true }); } catch {} }
fs.copyFileSync(GOLDEN_PATH, DB_PATH);
for (const s of ['-wal', '-shm']) { try { fs.rmSync(`${DB_PATH}${s}`, { force: true }); } catch {} }

const after = inspect(DB_PATH);
if (after?.error) fail(`restore left an unreadable database (${after.error}). Put ${safety} back by hand.`);

const verify = SIGNAL_TABLES
  .filter(t => golden.counts.has(t))
  .map(t => `${t}=${after.counts.get(t)}${(after.counts.get(t) ?? 0) === golden.counts.get(t) ? '' : `!want${golden.counts.get(t)}`}`)
  .join(' ');
console.log(`\nRestored : ${DB_PATH} (${after.bytes} B, v${after.version})`);
console.log(`Snapshot : ${verify}`);
console.log(`Rollback : copy ${path.basename(safety)} back over pos.db`);

prune(/^pos\.pre-reset-\d{8}-\d{6}(-\d+)?\.db$/, KEEP);
console.log('\nDone. Restart the demo server; every device has to log in again (sessions came from the snapshot).');
if (process.env.POS_DEMO !== '1') {
  console.log('NOTE: POS_DEMO is not 1 in this shell. If this data dir belongs to a real till, stop here.');
}
