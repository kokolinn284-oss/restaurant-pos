/*
 * Demo-mode gate (POS_DEMO=1).
 *
 * The public showcase at restaurant.dataitm.com is driven by strangers, so two things have to hold
 * at once and they pull against each other: the till must still work end to end, and no visitor may
 * be able to leave the fixtures broken for the next one. Phase 1 asserts both halves through a live
 * server, phase 2 proves the whole guard is inert when the flag is off (the shop instance must not
 * change behaviour at all), and phase 3 round-trips the nightly snapshot that cleans up what the
 * guard deliberately allows — bills, expenses and other accumulations.
 *
 *   FROZEN  master data deletion, bulk writes, settings, staff, role grants, backup download
 *   FREE    opening a bill, adding lines, paying, creating a dish, removing a wrong line
 *
 * Every boot uses a throwaway POS_DATA_DIR and a random port; the real ./data is never opened.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-demo-'));
const HINT = 'Owner 1234 · Cashier 1111 · Waiter 2222';

let failed = 0;
let passed = 0;
const check = (cond, message) => {
  if (cond) { passed += 1; return true; }
  failed += 1;
  console.error(`  FAIL ${message}`);
  return false;
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function boot({ port, dataDir, demo }) {
  const env = {
    ...process.env, PORT: String(port),
    POS_DATA_DIR: dataDir, POS_BACKUP_DIR: path.join(dataDir, 'bak'),
  };
  if (demo) env.POS_DEMO = '1'; else delete env.POS_DEMO;
  if (demo) env.POS_DEMO_HINT = HINT; else delete env.POS_DEMO_HINT;
  const server = spawn(process.execPath, ['server/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', d => { log += d; });
  server.stderr.on('data', d => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const req = async (p, { method = 'GET', body, token } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = {};
    try { data = await res.clone().json(); } catch { data = { raw: await res.text() }; }
    return { status: res.status, data };
  };
  for (let i = 0; i < 80; i++) {
    try { if ((await req('/api/health')).status === 200) break; } catch {}
    await sleep(200);
  }
  return { base, req, log: () => log, server, dataDir };
}

/* Waits for the child to exit and for SQLite to release the WAL, so the next step can copy the file.
   Windows cannot deliver SIGTERM as a graceful signal, so the killed server leaves its WAL behind
   with committed pages still in it; folding those into pos.db is what a clean shutdown would have
   done, and it is also the state the nightly cron sees after `systemctl stop`. */
async function shutdown(handle) {
  if (handle.server.exitCode === null) {
    await new Promise(r => { handle.server.once('exit', r); handle.server.kill('SIGTERM'); setTimeout(r, 6000); });
  }
  for (let i = 0; i < 25; i++) {
    try {
      const db = new DatabaseSync(path.join(handle.dataDir, 'pos.db'));
      db.exec('PRAGMA busy_timeout = 5000;');
      db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      db.close();
    } catch { /* still holding the handle, try again */ }
    const wal = path.join(handle.dataDir, 'pos.db-wal');
    if (!fs.existsSync(wal) || fs.statSync(wal).size === 0) {
      try { fs.rmSync(`${wal}-shm`, { force: true }); } catch {}
      return true;
    }
    await sleep(200);
  }
  return false;
}

const runReset = (dataDir, args = []) => spawnSync(process.execPath,
  ['scripts/reset-demo.mjs', `--data-dir=${dataDir}`, ...args],
  { cwd: root, encoding: 'utf8', env: { ...process.env, POS_DEMO: '1' } });

/* Calls the guard must refuse while the flag is on, with the shape each one needs. */
const frozenCalls = (token, ctx) => [
  [`DELETE /api/items/${ctx.itemId}`, () => ctx.req(`/api/items/${ctx.itemId}`, { method: 'DELETE', token })],
  ['POST /api/items/bulk-delete', () => ctx.req('/api/items/bulk-delete', { method: 'POST', token, body: { ids: [ctx.itemId] } })],
  ['POST /api/inventory/bulk-import', () => ctx.req('/api/inventory/bulk-import', { method: 'POST', token, body: { csv: 'a,b\n1,2' } })],
  ['PATCH /api/settings', () => ctx.req('/api/settings', { method: 'PATCH', token, body: { tax_rate: 0 } })],
  ['POST /api/staff', () => ctx.req('/api/staff', { method: 'POST', token, body: { name: 'vandál', role: 'cashier', pin: '9999' } })],
  ['PATCH /api/staff/1', () => ctx.req('/api/staff/1', { method: 'PATCH', token, body: { pin: '0000' } })],
  ['PUT /api/role-permissions', () => ctx.req('/api/role-permissions', { method: 'PUT', token, body: { cashier: {} } })],
  ['POST /api/role-permissions/reset', () => ctx.req('/api/role-permissions/reset', { method: 'POST', token, body: {} })],
  ['DELETE /api/categories/1', () => ctx.req('/api/categories/1', { method: 'DELETE', token })],
  ['DELETE /api/tables/1', () => ctx.req('/api/tables/1', { method: 'DELETE', token })],
  ['DELETE /api/customers/1', () => ctx.req('/api/customers/1', { method: 'DELETE', token })],
  ['GET /api/backup', () => ctx.req('/api/backup', { token })],
];

async function assertFrozen(ctx, token) {
  for (const [label, call] of frozenCalls(token, ctx)) {
    const r = await call();
    check(r.status === 403 && r.data?.demo === true,
      `${label} must be frozen in demo mode, got ${r.status} ${JSON.stringify(r.data).slice(0, 90)}`);
  }
}

/* The showcase has to be operable: a prospect who cannot take a bill is not evaluating a POS. */
async function assertFree(ctx, token) {
  const bill = await ctx.req('/api/orders', { method: 'POST', token, body: { type: 'takeaway', guests: 1 } });
  check(bill.status === 200 && bill.data.id, `opening a takeaway bill must work, got ${bill.status} ${JSON.stringify(bill.data).slice(0, 90)}`);

  const line = await ctx.req(`/api/orders/${bill.data.id}/items`, {
    method: 'POST', token,
    body: { itemId: ctx.itemId, name: 'လက်ရှိဟင်း', price: ctx.price, qty: 1 },
  });
  check(line.status === 200 && line.data.id, `adding an order line must work, got ${line.status} ${JSON.stringify(line.data).slice(0, 90)}`);

  const drop = await ctx.req(`/api/order-items/${line.data.id}`, { method: 'DELETE', token });
  check(drop.status !== 403 || drop.data?.demo !== true,
    `removing a wrong line is normal till work, must not be demo-frozen (got ${drop.status})`);

  const created = await ctx.req('/api/items', {
    method: 'POST', token,
    body: { category_id: ctx.categoryId, name: 'ဥပမာ ထပ်ထည့်သောဟင်း', price: 2400 },
  });
  check(created.status === 200 && created.data.id, `creating a dish must work, got ${created.status} ${JSON.stringify(created.data).slice(0, 90)}`);
  if (created.data.id) {
    const patched = await ctx.req(`/api/items/${created.data.id}`, { method: 'PATCH', token, body: { price: 2500 } });
    check(patched.status === 200, `editing a price must work, got ${patched.status} ${JSON.stringify(patched.data).slice(0, 90)}`);
  }

  const paid = await ctx.req(`/api/orders/${bill.data.id}/pay`, {
    method: 'POST', token, body: { discount: 0, payments: [{ method: 'cash', amount: ctx.price }] },
  });
  check(paid.status === 200 || paid.status === 400,
    `settling a bill must reach the till logic, not the demo guard (got ${paid.status} ${JSON.stringify(paid.data).slice(0, 90)}`);
}

const countItems = (dataDir) => {
  const db = new DatabaseSync(path.join(dataDir, 'pos.db'));
  try { return db.prepare('SELECT COUNT(*) AS c FROM menu_items').get().c; }
  finally { db.close(); }
};

let demo = null;
let plain = null;
try {
  const demoDir = path.join(tmp, 'demo-data');
  const plainDir = path.join(tmp, 'plain-data');
  fs.mkdirSync(demoDir, { recursive: true });
  fs.mkdirSync(plainDir, { recursive: true });
  demo = await boot({ port: 3981, dataDir: demoDir, demo: true });
  plain = await boot({ port: 3982, dataDir: plainDir, demo: false });

  /* --- what the flag advertises --- */
  const shop = await demo.req('/api/shop');
  check(shop.data.demo === true, `/api/shop must report demo, got ${JSON.stringify(shop.data)}`);
  check(shop.data.demo_hint === HINT, `/api/shop must echo POS_DEMO_HINT, got "${shop.data.demo_hint}"`);
  const health = await demo.req('/api/health');
  check(health.data.demo === true, '/api/health must report demo');
  check(demo.log().includes('[demo] POS_DEMO=1'), 'the boot log must say demo mode is on');

  const plainShop = await plain.req('/api/shop');
  check(plainShop.data.demo === false && !plainShop.data.demo_hint,
    `a normal instance must not advertise a demo, got ${JSON.stringify(plainShop.data)}`);
  check(!plain.log().includes('[demo]'), 'a normal instance must stay quiet about demo mode');

  const login = await demo.req('/api/auth/login', { method: 'POST', body: { pin: '1234' } });
  check(login.status === 200 && login.data.token, `seed PIN must still log in, got ${login.status}`);
  const token = login.data.token;

  const boot2 = await demo.req('/api/bootstrap', { token });
  check(boot2.data.demo === true, '/api/bootstrap must carry the demo flag for the UI chip');
  const plainLogin = await plain.req('/api/auth/login', { method: 'POST', body: { pin: '1234' } });
  const plainBoot = await plain.req('/api/bootstrap', { token: plainLogin.data.token });
  check(plainBoot.data.demo === false, 'bootstrap on a shop instance must be demo:false');

  const ctx = {
    req: demo.req,
    itemId: boot2.data.items[0].id,
    price: Number(boot2.data.items[0].price),
    categoryId: boot2.data.categories[0].id,
  };

  /* --- the guard, and that RBAC still answers first where it applies --- */
  await assertFrozen(ctx, token);
  const noAuth = await demo.req('/api/items/1', { method: 'DELETE' });
  check(noAuth.status === 401, `an unauthenticated write must still be 401, got ${noAuth.status}`);
  const waiterPin = await demo.req('/api/auth/login', { method: 'POST', body: { pin: '2222' } });
  const waiter = await demo.req(`/api/items/${ctx.itemId}`, { method: 'DELETE', token: waiterPin.data.token });
  check(waiter.status === 403, 'a waiter must stay denied by role rules as well');

  /* --- the till still works --- */
  await assertFree(ctx, token);

  /* --- and everything is untouched when the flag is off --- */
  const plainToken = plainLogin.data.token;
  const plainItem = plainBoot.data.items[0].id;
  const unfrozen = [
    [`DELETE /api/items`, () => plain.req(`/api/items/${plainItem}`, { method: 'DELETE', token: plainToken })],
    ['PATCH /api/settings', () => plain.req('/api/settings', { method: 'PATCH', token: plainToken, body: { tax_rate: 5 } })],
    ['GET /api/backup', () => plain.req('/api/backup', { token: plainToken })],
    ['POST /api/staff', () => plain.req('/api/staff', { method: 'POST', token: plainToken, body: { name: 'သစ်', role: 'cashier', pin: '3456' } })],
  ];
  for (const [label, call] of unfrozen) {
    const r = await call();
    check(r.status !== 403 || r.data?.demo !== true,
      `${label} must not be demo-frozen on a normal instance, got ${r.status} ${JSON.stringify(r.data).slice(0, 90)}`);
  }
  const plainBootstrap = await plain.req('/api/bootstrap', { token: plainToken });
  check(plainBootstrap.data.items.every(i => i.id !== plainItem), `the shop DELETE must really delete, got ${JSON.stringify(plainBootstrap.data.items.map(i => i.id))}`);

  /* --- the nightly snapshot --- */
  if (!(await shutdown(demo))) check(false, 'demo server kept the WAL open; cannot test the snapshot safely');
  const dirtyBefore = countItems(demoDir);
  const saved = runReset(demoDir, ['--save', '--yes']);
  check(saved.status === 0, `--save --yes must succeed, got ${saved.status}\n${saved.stdout}\n${saved.stderr}`);
  check(fs.existsSync(path.join(demoDir, 'pos.demo-golden.db')), 'the golden snapshot file must exist');
  check(saved.stdout.includes('Saved    :'), `--save must report the snapshot, got:\n${saved.stdout.slice(-300)}`);

  const db = new DatabaseSync(path.join(demoDir, 'pos.db'));
  const cat = db.prepare('SELECT id FROM categories ORDER BY id LIMIT 1').get().id;
  db.prepare("INSERT INTO menu_items (category_id, name, price, sort, available) VALUES (?, 'ညနေပိုင်း ထပ်ရိုက်ထားသောဟင်း', 900, 99, 1)")
    .run(cat);
  db.close();
  const dirtyAfter = countItems(demoDir);
  check(dirtyAfter === dirtyBefore + 1, `the junk row must land, ${dirtyBefore} → ${dirtyAfter}`);

  const dry = runReset(demoDir);
  check(dry.status === 2, `a run without --yes must exit 2, got ${dry.status}`);
  check(dry.stdout.includes('DRY RUN'), 'a run without --yes must say so');
  check(!fs.readdirSync(demoDir).some(f => /^pos\.pre-reset-/.test(f)), 'a dry run must not write a safety copy');
  check(countItems(demoDir) === dirtyAfter, 'a dry run must not restore anything');

  const restored = runReset(demoDir, ['--yes']);
  check(restored.status === 0, `--yes must succeed, got ${restored.status}\n${restored.stdout}\n${restored.stderr}`);
  check(countItems(demoDir) === dirtyBefore, `restore must drop the junk row, ${countItems(demoDir)} vs ${dirtyBefore}`);
  check(fs.readdirSync(demoDir).filter(f => /^pos\.pre-reset-/.test(f)).length === 1,
    'a restore parks exactly one pre-reset copy');
  check(restored.stdout.includes('Restored :'), '--yes must report the restore');

  const again = runReset(demoDir, ['--yes']);
  check(again.status === 0 && countItems(demoDir) === dirtyBefore, 'restoring twice must stay clean');
  const goldened = new DatabaseSync(path.join(demoDir, 'pos.demo-golden.db'), { readOnly: true });
  const goldenRows = goldened.prepare('SELECT COUNT(*) AS c FROM menu_items').get().c;
  goldened.close();
  check(goldenRows === dirtyBefore, `the snapshot must not drift when restored, golden=${goldenRows} live=${countItems(demoDir)}`);
} catch (e) {
  failed += 1;
  console.error(`  FAIL fatal: ${e?.stack || e}`);
} finally {
  for (const handle of [demo, plain]) {
    try { if (handle && handle.server.exitCode === null) handle.server.kill('SIGTERM'); } catch {}
  }
  await sleep(600);
  for (let i = 0; i < 25; i++) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); break; } catch { await sleep(250); }
  }
}

console.log(`\n=== DEMO VERIFY: ${failed}/${passed + failed} failing ===`);
process.exit(failed ? 1 : 0);
