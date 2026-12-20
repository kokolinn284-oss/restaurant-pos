/* Purge the pre-timezone-fix demo ledger, keep everything the owner typed in.

   The app went live while the server process ran in UTC, so the daily cutoffs on those
   test bills are wrong. A TZ fix has shipped (server/db.js pins Asia/Yangon); this wipes
   the transactional history and leaves staff, menu, tables, inventory levels, suppliers
   and settings exactly as they are.

   There is no undo — a timestamped backup is written first and the run aborts if it is
   missing, empty or unreadable.

   Usage:
     node scripts/purge-demo.mjs --help
     node scripts/purge-demo.mjs                      counts only, exits 2 (nothing touched)
     node scripts/purge-demo.mjs --yes                backup + delete against ./data
     node scripts/purge-demo.mjs --customers --yes    also drop the seeded demo members
     node scripts/purge-demo.mjs --data-dir=<path> --yes

   POS_DATA_DIR wins over the default `./data`, exactly like server/db.js; --data-dir wins
   over both. This script never creates a database and never runs a migration.
*/
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const argv = process.argv.slice(2);

const USAGE = `purge-demo.mjs — wipe demo transactions, keep configuration

  node scripts/purge-demo.mjs --help                 this text
  node scripts/purge-demo.mjs                        dry run: prints counts, exits 2
  node scripts/purge-demo.mjs --yes                  backup, then delete
  node scripts/purge-demo.mjs --customers --yes      also delete the seeded demo members
  node scripts/purge-demo.mjs --data-dir=<path> --yes

Database resolution matches the app: --data-dir, else POS_DATA_DIR, else <cwd>/data;
the file is always pos.db inside it. Nothing is deleted without --yes.
Members are kept by default: a live shop may have real credit balances attached.`;

const fail = (message) => { console.error(`\nABORT — ${message}`); process.exit(1); };

for (const a of argv) {
  if (a === '--yes' || a === '--help' || a === '-h' || a === '--customers' || a.startsWith('--data-dir=')) continue;
  fail(`unknown option "${a}" — run node scripts/purge-demo.mjs --help`);
}
if (argv.includes('--help') || argv.includes('-h')) { console.log(USAGE); process.exit(0); }

const YES = argv.includes('--yes');
const WITH_CUSTOMERS = argv.includes('--customers');
const override = argv.find(a => a.startsWith('--data-dir='))?.slice('--data-dir='.length).trim();
if (argv.some(a => a.startsWith('--data-dir=')) && !override) fail('--data-dir= needs a path');

/* Same resolution as server/db.js: POS_DATA_DIR, else <cwd>/data, file pos.db. */
const source = override ? '--data-dir' : (process.env.POS_DATA_DIR ? 'POS_DATA_DIR' : 'default <cwd>/data');
const DATA_DIR = path.resolve(override || process.env.POS_DATA_DIR || path.resolve(process.cwd(), 'data'));
const DB_PATH = path.join(DATA_DIR, 'pos.db');

/* Child rows before parents — order is verified against server/db.js and migrations
   001..006 (grn_items -> goods_receipts/po_items, stock_count_items -> stock_counts,
   credit_payments -> credits, order_item_modifiers -> order_items -> orders). */
const GROUPS = [
  {
    title: 'sales',
    why: 'the bills and tables whose daily cutoffs were computed in UTC',
    tables: ['order_item_modifiers', 'order_items', 'payments', 'credit_payments', 'credits', 'orders', 'shifts', 'reservations'],
  },
  {
    title: 'purchasing / stock history',
    why: 'PO, GRN, supplier ledger and stock movement history written during testing',
    tables: ['grn_items', 'po_items', 'goods_receipts', 'purchase_orders', 'stock_count_items', 'stock_counts', 'supplier_ledger', 'stock_moves'],
  },
  {
    title: 'money / records',
    why: 'expenses plus the audit trail and login rows that only describe test activity',
    tables: ['expenses', 'audit_logs', 'sessions'],
  },
];

/* The seeder's demo members. Only ever removed on request: a real shop's regulars live here, and
   their points and credit balances cannot be rebuilt. server/db.js only seeds them on a brand-new
   database, so once they are gone they do not come back on the next boot. */
if (WITH_CUSTOMERS) {
  GROUPS.push({
    title: 'demo members (--customers)',
    why: 'the three seeded members that came with a fresh database',
    tables: ['customers'],
  });
}

/* Configuration the owner typed in — deliberately untouched. role_permissions and the KDS
   screen config are rows in settings (not tables); the menu category table is `categories`. */
const KEEP = [
  'staff', 'settings', 'categories', 'menu_items', 'tables', 'promotions', 'suppliers',
  'inventory_items', 'inventory_categories', 'inventory_units', 'payment_methods',
  'expense_categories', 'recipe_items', 'waste_reasons',
];

const stamp = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
  + `-${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}${String(d.getSeconds()).padStart(2, '0')}`;

const rowsOf = (handle, table) => handle.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get().c;

if (!fs.existsSync(DB_PATH)) {
  fail(`no database at ${DB_PATH} (resolved from ${source}). Start the server once, or pass --data-dir=<path>.`);
}
if (!fs.statSync(DB_PATH).isFile()) fail(`${DB_PATH} is not a file.`);

let db;
try { db = new DatabaseSync(DB_PATH); } catch (e) { fail(`cannot open ${DB_PATH}: ${e.message}`); }
db.exec('PRAGMA busy_timeout = 5000;');
db.exec('PRAGMA foreign_keys = ON;');

let present;
try {
  present = new Set(db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
  ).all().map(r => r.name));
} catch (e) {
  db.close();
  fail(`cannot read the schema of ${DB_PATH}: ${e.message}`);
}
if (!present.has('orders')) { db.close(); fail(`${DB_PATH} has no "orders" table — that is not this app's database.`); }

const purgeTables = GROUPS.flatMap(g => g.tables).filter(t => present.has(t));
const missing = GROUPS.flatMap(g => g.tables).filter(t => !present.has(t));
const kept = KEEP.filter(t => present.has(t));
const unclassified = [...present].filter(t => !purgeTables.includes(t) && !kept.includes(t)).sort();

const before = new Map();
for (const t of [...purgeTables, ...kept, ...unclassified]) before.set(t, rowsOf(db, t));

console.log(`\nDatabase : ${DB_PATH}`);
console.log(`Resolved : --data-dir / POS_DATA_DIR / <cwd>/data -> ${source}`);
console.log(`Schema   : PRAGMA user_version = ${db.prepare('PRAGMA user_version').get().user_version}, ${present.size} tables`);
console.log(`\nWould delete (${purgeTables.reduce((n, t) => n + before.get(t), 0)} rows):`);
for (const g of GROUPS) {
  const live = g.tables.filter(t => present.has(t));
  if (!live.length) continue;
  console.log(`  ${g.title} — ${g.why}`);
  for (const t of live) console.log(`    ${t.padEnd(20)} ${String(before.get(t)).padStart(7)}`);
}
if (missing.length) console.log(`  absent from this schema, skipped: ${missing.join(', ')}`);
console.log('\nKept (configuration):');
for (const t of kept) console.log(`  ${t.padEnd(20)} ${String(before.get(t)).padStart(7)}`);
console.log('  role_permissions, kds_settings, tax/service rates live inside settings — kept.');
if (unclassified.length) {
  console.log('\nLeft untouched (unclassified) — not in either list, so NOT deleted:');
  for (const t of unclassified) console.log(`  ${t.padEnd(20)} ${String(before.get(t)).padStart(7)}`);
}
console.log('\nWARNING: inventory_items.qty is NOT recomputed or reset. Stock stays at its current');
console.log('         physical level while the movements that produced it are gone — the ledger and');
console.log('         the quantities become independent from here on. Do a stock count if you need');
console.log('         them reconciled.');
console.log('WARNING: sessions is cleared, so every till and device has to log in again.');

if (!YES) {
  db.close();
  console.log('\nDRY RUN — nothing was changed. Re-run with --yes to back up and delete.');
  process.exit(2);
}

/* Backup before the first DELETE, and abort if the backup is not usable. */
let backupPath = '';
try {
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
  const wal = `${DB_PATH}-wal`;
  if (fs.existsSync(wal) && fs.statSync(wal).size > 0) fail('the WAL still holds uncheckpointed pages — stop the server and retry.');
  backupPath = path.join(DATA_DIR, `pos.pre-purge-${stamp(new Date())}.db`);
  if (fs.existsSync(backupPath)) fail(`backup target ${backupPath} already exists — refusing to overwrite it.`);
  fs.copyFileSync(DB_PATH, backupPath);
} catch (e) {
  db.close();
  fail(`backup failed (${e.message}) — no data was touched.`);
}
if (!fs.existsSync(backupPath) || fs.statSync(backupPath).size === 0) {
  db.close();
  fail(`backup ${backupPath} is missing or empty — no data was touched.`);
}
/* Read the backup straight back, so a half-written copy can never be trusted. Opening a
   WAL-mode file spawns -wal/-shm beside it; drop only the pair this probe itself created. */
const sidecars = ['-wal', '-shm'];
const preexisting = sidecars.filter(s => fs.existsSync(`${backupPath}${s}`));
try {
  const b = new DatabaseSync(backupPath, { readOnly: true });
  const probe = ['orders', 'payments', 'stock_moves'].filter(t => present.has(t));
  const readable = probe.map(t => `${t}=${rowsOf(b, t)}`).join(' ');
  b.close();
  for (const s of sidecars) {
    if (preexisting.includes(s)) continue;
    try { fs.rmSync(`${backupPath}${s}`, { force: true }); } catch {}
  }
  console.log(`\nBackup   : ${backupPath} (${fs.statSync(backupPath).size} bytes, readable: ${readable || 'ok'})`);
} catch (e) {
  db.close();
  fail(`backup ${backupPath} cannot be read back (${e.message}) — no data was touched.`);
}

const deleted = new Map();
let total = 0;
db.exec('BEGIN');
try {
  for (const g of GROUPS) {
    for (const t of g.tables) {
      if (!present.has(t)) continue;
      const n = db.prepare(`DELETE FROM "${t}"`).run().changes;
      deleted.set(t, n);
      total += n;
    }
  }
  db.exec('COMMIT');
} catch (e) {
  try { db.exec('ROLLBACK'); } catch {}
  db.close();
  fail(`delete rolled back (${e.message}). Backup ${backupPath} is untouched; the database is unchanged.`);
}

const afterCount = purgeTables.reduce((n, t) => n + rowsOf(db, t), 0);
const keptDrift = kept.filter(t => rowsOf(db, t) !== before.get(t));
const version = db.prepare('PRAGMA user_version').get().user_version;
db.close();

console.log('\nDeleted:');
for (const [t, n] of deleted) console.log(`  ${t.padEnd(20)} ${String(n).padStart(7)}`);
console.log(`  ${'TOTAL'.padEnd(20)} ${String(total).padStart(7)}`);
console.log(`\nRows still in the transactional tables: ${afterCount} (expected 0)`);
if (keptDrift.length) console.log(`NOTE: configuration tables changed row count: ${keptDrift.join(', ')}`);
console.log(`Backup: ${backupPath}`);
console.log(`Rerun note: PRAGMA user_version is untouched (${version}), so the server will not replay`);
console.log('          migrations on next boot. seed() does run again, but it only fills a brand-new');
console.log('          database (staff empty), so purged demo rows do not come back.');
console.log('\nDone. Restart the server and open a bill to confirm the cutoff now rolls at Yangon time.');
if (total > 0) console.log('(The file does not shrink on its own; run VACUUM manually if you need it to.)');
