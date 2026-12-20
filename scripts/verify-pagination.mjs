/*
 * Server-side paging + totals gate.
 *
 * Everything here runs against a throwaway POS_DATA_DIR and a random port: the seed rows
 * are bulk-written so the limits actually bite (1005 paid bills in one day also proves the
 * reports queries no longer scale their parameter list with the bill count).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-paging-'));
const port = 4700 + Math.floor(Math.random() * 150);
const base = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), POS_DATA_DIR: path.join(tmp, 'data') },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

let failed = 0;
let passed = 0;
const check = (cond, message) => {
  if (cond) { passed += 1; return true; }
  failed += 1;
  console.error(`  FAIL ${message}`);
  return false;
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(200);
  }
  throw new Error(`Server did not start.\n${serverLog}`);
}

async function raw(p, token) {
  const res = await fetch(base + p, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  return { status: res.status, data, headers: res.headers, isArray: Array.isArray(data) };
}

const today = (() => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
})();
const ts = (day, h, m) => `${day} ${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00`;

/* Walk every page the way a client would, so overlap and short pages are visible. */
async function walk(endpoint, token, { page = 50, rowsOf, keyOf = (r) => r.id } = {}) {
  const seen = [];
  const counts = [];
  let total = null;
  for (let offset = 0; ; offset += page) {
    const sep = endpoint.includes('?') ? '&' : '?';
    const res = await raw(`${endpoint}${sep}limit=${page}&offset=${offset}`, token);
    if (res.status !== 200) return { error: `HTTP ${res.status} at offset ${offset}`, seen, total };
    const rows = Array.isArray(res.data) ? res.data : res.data?.[rowsOf ?? 'rows'] ?? res.data?.orders ?? res.data?.receipts ?? res.data?.entries ?? [];
    counts.push(rows.length);
    total = Number(res.headers.get('X-Total-Count'));
    if (!rows.length) break;
    seen.push(...rows.map(keyOf));
    if (seen.length >= total) break;
  }
  return { seen, counts, total };
}

try {
  const health = await waitForServer();
  check(typeof health.timezone === 'string' && health.timezone.length > 0, `/api/health timezone missing: ${JSON.stringify(health)}`);
  check(Number.isFinite(health.tzOffsetMinutes), `/api/health tzOffsetMinutes must be a number: ${health.tzOffsetMinutes}`);

  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '1234' })
  });
  const session = await loginRes.json();
  check(loginRes.status === 200 && session.token, `owner login failed: ${loginRes.status}`);
  const token = session.token;

  /* ---------- bulk seed ---------- */
  const db = new DatabaseSync(path.join(tmp, 'data', 'pos.db'));
  db.exec('PRAGMA busy_timeout = 5000;');
  const staffId = db.prepare("SELECT id FROM staff WHERE role = 'owner' ORDER BY id LIMIT 1").get().id;
  const menu = db.prepare("SELECT id, name, price, cost, is_alcohol FROM menu_items WHERE price > 0 ORDER BY id LIMIT 40").all();
  const alcohol = menu.filter(m => m.is_alcohol);
  const plain = menu.filter(m => !m.is_alcohol);
  check(alcohol.length > 0 && plain.length > 0, `seed menu must contain alcohol and non-alcohol items (got ${alcohol.length}/${plain.length})`);

  const insCustomer = db.prepare('INSERT INTO customers (name, phone, points, tier, note) VALUES (?, ?, ?, ?, \'seed\')');
  const TIERS = ['normal', 'silver', 'gold'];
  for (let i = 1; i <= 250; i++) {
    insCustomer.run(`PT Member ${String(i).padStart(3, '0')}`, `097700${String(1000 + i)}`, i * 7, TIERS[i % 3]);
  }

  const insOrder = db.prepare(`
    INSERT INTO orders (order_no, type, status, guests, staff_id, customer_id, subtotal, discount, tax, service, total,
                        opened_at, closed_at, customer_name, customer_phone, source)
    VALUES (?, 'dine_in', 'paid', 2, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, 'pos')
  `);
  const insItem = db.prepare('INSERT INTO order_items (order_id, item_id, name, price, qty, status, created_at) VALUES (?, ?, ?, ?, ?, \'served\', ?)');
  const insPay = db.prepare('INSERT INTO payments (order_id, method, amount, staff_id, paid_at) VALUES (?, ?, ?, ?, ?)');
  const METHODS = ['cash', 'kbzpay', 'bank'];
  for (let i = 1; i <= 1005; i++) {
    const closed = ts(today, 8 + (i % 12), i % 60);
    const cust = db.prepare('SELECT id, name, phone FROM customers ORDER BY id LIMIT 1 OFFSET ?').get(i % 250);
    const a = alcohol[i % alcohol.length];
    const b = plain[i % plain.length];
    const subtotal = a.price * 2 + b.price * 3;
    const discount = i % 5 === 0 ? 500 : 0;
    const r = insOrder.run(`PT-${String(i).padStart(4, '0')}`, staffId, cust.id, subtotal, discount,
      subtotal - discount, closed, closed, cust.name, cust.phone);
    const oid = Number(r.lastInsertRowid);
    insItem.run(oid, a.id, a.name, a.price, 2, closed);
    insItem.run(oid, b.id, b.name, b.price, 3, closed);
    if (i % 7 === 0) insItem.run(oid, null, 'Ghost dish', 900, 1, closed);
    insPay.run(oid, METHODS[i % METHODS.length], subtotal - discount, staffId, closed);
  }

  const insCredit = db.prepare('INSERT INTO credits (customer_id, order_id, amount, paid, note, created_at, settled_at) VALUES (?, ?, ?, ?, \'seed\', ?, ?)');
  const openOrders = db.prepare("SELECT id FROM orders WHERE status = 'paid' ORDER BY id DESC LIMIT 260").all();
  for (let i = 0; i < 260; i++) {
    const cust = db.prepare('SELECT id FROM customers ORDER BY id LIMIT 1 OFFSET ?').get(i % 250);
    const amount = 1000 + i * 13;
    const settled = i % 2 === 0;
    insCredit.run(cust.id, openOrders[i].id, amount, settled ? amount : Math.round(amount / 3),
      ts(today, 9, i % 60), settled ? ts(today, 10, i % 60) : null);
  }

  const insExpense = db.prepare('INSERT INTO expenses (category, amount, note, created_at, staff_id, spent_on, method, vendor) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const CATS = ['ပစ္စည်းဝယ်ခြင်း', 'လစာ', 'ဆိုင်ငှားခ'];
  for (let i = 1; i <= 400; i++) {
    insExpense.run(CATS[i % CATS.length], 300 * i, `note ${i}`, ts(today, 8, i % 60), staffId, today,
      i % 3 === 0 ? 'bank' : 'cash', `PT Vendor ${i}`);
  }

  const insShift = db.prepare('INSERT INTO shifts (staff_id, opened_at, closed_at, opening_cash, closing_cash, note) VALUES (?, ?, ?, ?, ?, \'seed\')');
  for (let i = 1; i <= 70; i++) {
    insShift.run(staffId, ts(today, 7, 0), ts(today, 20, 0), 10000, 9000 + i);
  }

  const insSup = db.prepare('INSERT INTO suppliers (name, phone) VALUES (?, ?)');
  const supIds = [];
  for (let i = 1; i <= 5; i++) supIds.push(Number(insSup.run(`PT Supplier ${i}`, `09770090${i}`).lastInsertRowid));
  const insPo = db.prepare(`
    INSERT INTO purchase_orders (po_no, supplier_id, status, order_date, subtotal, discount, total, created_by, created_at)
    VALUES (?, ?, 'ordered', ?, ?, 0, ?, ?, ?)
  `);
  for (let i = 1; i <= 150; i++) insPo.run(`PTPO-${String(i).padStart(4, '0')}`, supIds[i % supIds.length], today, 1000 * i, 1000 * i, staffId, ts(today, 9, i % 60));
  const insGrn = db.prepare(`
    INSERT INTO goods_receipts (grn_no, supplier_id, received_at, invoice_no, invoice_total, paid_amount, status, created_by, created_at, discount)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
  `);
  for (let i = 1; i <= 130; i++) {
    insGrn.run(`PTGRN-${String(i).padStart(4, '0')}`, supIds[i % supIds.length], ts(today, 10, i % 60),
      `INV${i}`, 5000 * i, i % 4 === 0 ? 0 : 5000 * i, 'received', staffId, ts(today, 10, i % 60));
  }
  const insLedger = db.prepare(`
    INSERT INTO supplier_ledger (supplier_id, entry_type, ref_type, ref_id, amount, method, note, created_by, created_at)
    VALUES (?, 'invoice', 'grn', ?, ?, '', 'seed', ?, ?)
  `);
  for (let i = 1; i <= 200; i++) {
    insLedger.run(supIds[i % supIds.length], i, 250 * i, staffId, ts(today, 11, i % 60));
  }
  db.close();

  /* Expectations are read back from the file because a fresh install also ships demo rows. */
  const dbNow = new DatabaseSync(path.join(tmp, 'data', 'pos.db'), { readOnly: true });
  const cnt = (sql, ...args) => dbNow.prepare(sql).get(...args).c;

  /* ---------- paging behaviour ---------- */
  const listCases = [
    { name: 'customers', endpoint: '/api/customers', count: cnt('SELECT COUNT(*) AS c FROM customers'), max: 1000, dflt: 200, strictIdDesc: true },
    { name: 'orders/history', endpoint: `/api/orders/history?from=${today}&to=${today}`,
      count: cnt("SELECT COUNT(*) AS c FROM orders WHERE status = 'paid' AND date(closed_at) BETWEEN ? AND ?", today, today), max: 500, dflt: 200 },
    { name: 'credits (open)', endpoint: '/api/credits',
      count: cnt('SELECT COUNT(*) AS c FROM credits c JOIN customers cu ON cu.id = c.customer_id WHERE c.settled_at IS NULL'), max: 500, dflt: 200, strictIdDesc: true },
    { name: 'credits (all)', endpoint: '/api/credits?all=1',
      count: cnt('SELECT COUNT(*) AS c FROM credits c JOIN customers cu ON cu.id = c.customer_id'), max: 500, dflt: 200, strictIdDesc: true },
    { name: 'shifts', endpoint: '/api/shifts', count: cnt('SELECT COUNT(*) AS c FROM shifts'), max: 300, dflt: 60,
      keyOf: (r) => r?.shift?.id ?? r.id },
    { name: 'expenses', endpoint: `/api/expenses?from=${today}&to=${today}`,
      count: cnt(`SELECT COUNT(*) AS c FROM expenses WHERE COALESCE(NULLIF(spent_on, ''), date(created_at)) = ?`, today),
      max: 1000, dflt: 200, rowsOf: 'rows' },
    { name: 'purchase-orders', endpoint: '/api/purchase-orders', count: cnt('SELECT COUNT(*) AS c FROM purchase_orders'), max: 500, dflt: 100, rowsOf: 'orders', strictIdDesc: true },
    { name: 'goods-receipts', endpoint: '/api/goods-receipts', count: cnt('SELECT COUNT(*) AS c FROM goods_receipts'), max: 500, dflt: 100, rowsOf: 'receipts', strictIdDesc: true },
    { name: 'supplier-ledger', endpoint: `/api/supplier-ledger?supplier_id=${supIds[0]}`,
      count: cnt('SELECT COUNT(*) AS c FROM supplier_ledger WHERE supplier_id = ?', supIds[0]), max: 500, dflt: 100, rowsOf: 'entries' }
  ];

  for (const c of listCases) {
    const res = await raw(`${c.endpoint}${c.endpoint.includes('?') ? '&' : '?'}limit=60&offset=0`, token);
    check(res.status === 200, `${c.name}: HTTP ${res.status}`);
    const body = c.rowsOf ? res.data?.[c.rowsOf] : res.data;
    check(Array.isArray(body), `${c.name}: payload must stay an array (${c.rowsOf || 'root'})`);
    if (c.rowsOf) check(!Array.isArray(res.data), `${c.name}: object shape must be preserved`);
    check(Number.isFinite(Number(res.headers.get('X-Total-Count'))), `${c.name}: X-Total-Count header missing`);
    if (c.count !== null) {
      check(Number(res.headers.get('X-Total-Count')) === c.count,
        `${c.name}: X-Total-Count ${res.headers.get('X-Total-Count')} != seeded ${c.count}`);
    }

    const keyOf = c.keyOf || ((r) => r.id);
    const walkRes = await walk(c.endpoint, token, { page: 60, rowsOf: c.rowsOf, keyOf });
    check(!walkRes.error, `${c.name}: page walk failed (${walkRes.error})`);
    check(walkRes.total > 0, `${c.name}: X-Total-Count must be positive, got ${walkRes.total}`);
    check(new Set(walkRes.seen).size === walkRes.seen.length, `${c.name}: pages overlap or repeat rows`);
    if (c.count !== null) check(walkRes.seen.length === c.count, `${c.name}: walked ${walkRes.seen.length} of ${c.count}`);
    if (c.strictIdDesc) {
      check(walkRes.seen.every((id, i) => i === 0 || Number(id) < Number(walkRes.seen[i - 1])),
        `${c.name}: ordering must stay id DESC across pages`);
    }
    /* Page 1 must be byte-stable, otherwise a second request could repeat or drop rows. */
    const repeat = await raw(`${c.endpoint}${c.endpoint.includes('?') ? '&' : '?'}limit=60&offset=0`, token);
    const repeatBody = c.rowsOf ? repeat.data?.[c.rowsOf] : repeat.data;
    check(JSON.stringify(repeatBody.map(keyOf)) === JSON.stringify(walkRes.seen.slice(0, 60)),
      `${c.name}: repeated page 1 came back in a different order`);

    const def = await raw(c.endpoint, token);
    const defBody = c.rowsOf ? def.data?.[c.rowsOf] : def.data;
    check(defBody.length === Math.min(c.dflt, c.count ?? defBody.length),
      `${c.name}: default limit must be ${c.dflt}, got ${defBody.length}`);
    const clamp = await raw(`${c.endpoint}${c.endpoint.includes('?') ? '&' : '?'}limit=99999&offset=-5`, token);
    const clampBody = c.rowsOf ? clamp.data?.[c.rowsOf] : clamp.data;
    check(clampBody.length === Math.min(c.max, c.count ?? clampBody.length),
      `${c.name}: limit must clamp at ${c.max}, got ${clampBody.length}`);
    const junk = await raw(`${c.endpoint}${c.endpoint.includes('?') ? '&' : '?'}limit=abc&offset=xyz`, token);
    const junkBody = c.rowsOf ? junk.data?.[c.rowsOf] : junk.data;
    check(junkBody.length === Math.min(c.dflt, c.count ?? junkBody.length),
      `${c.name}: non-numeric limit must fall back to ${c.dflt}, got ${junkBody.length}`);
  }

  /* ---------- credits: exact unpaid sum while paging ---------- */
  const sumOutstanding = dbNow.prepare('SELECT COALESCE(SUM(amount - paid), 0) AS amount FROM credits WHERE settled_at IS NULL').get().amount;
  const two = await raw('/api/credits?limit=2&offset=0', token);
  check(two.data.length === 2, `credits: limit=2 must return 2 rows, got ${two.data.length}`);
  check(Number(two.headers.get('X-Total-Outstanding')) === Number(sumOutstanding),
    `credits: X-Total-Outstanding ${two.headers.get('X-Total-Outstanding')} != SQL ${sumOutstanding}`);
  const boot = await raw('/api/bootstrap', token);
  check(Number(boot.data.creditOutstanding) === Number(sumOutstanding), 'bootstrap creditOutstanding must match the ledger sum');
  check(Array.isArray(boot.data.customers), 'bootstrap customers must stay an array');

  /* ---------- server-side search must reach rows that were never loaded ---------- */
  const fetchAll = async (base, { page = 250, rowsOf } = {}) => {
    const sep = base.includes('?') ? '&' : '?';
    const out = [];
    for (let offset = 0; ; offset += page) {
      const r = await raw(`${base}${sep}limit=${page}&offset=${offset}`, token);
      if (r.status !== 200) return { rows: out, error: `HTTP ${r.status} at offset ${offset}` };
      const chunk = rowsOf ? (r.data?.[rowsOf] || []) : (r.data || []);
      out.push(...chunk);
      const total = Number(r.headers.get('X-Total-Count')) || 0;
      if (!chunk.length || out.length >= total) break;
    }
    return { rows: out };
  };

  /* Credits: the endpoint search must equal the same predicate replayed over the whole ledger,
     so a match on page 12 cannot hide behind an unloaded page. */
  const cNeedle = 'Member 01';
  const ledgerAll = await fetchAll('/api/credits?all=1');
  check(!ledgerAll.error, `credits: ledger walk failed (${ledgerAll.error})`);
  const lower = (v) => String(v ?? '').toLowerCase();
  const ledgerMatch = ledgerAll.rows.filter(c => lower(c.customer_name).includes(lower(cNeedle))
    || lower(c.phone).includes(lower(cNeedle)) || lower(c.note).includes(lower(cNeedle))
    || lower(c.order_no).includes(lower(cNeedle)));
  const openMatch = ledgerMatch.filter(c => !c.settled_at);
  check(openMatch.length > 2, `credits: the seed search must span more than one page (got ${openMatch.length} open matches)`);
  const credHit = await raw(`/api/credits?q=${encodeURIComponent(cNeedle)}&limit=2&offset=0`, token);
  check(credHit.data.length === Math.min(2, openMatch.length), `credits: q search page returned ${credHit.data.length} rows`);
  check(Number(credHit.headers.get('X-Total-Count')) === openMatch.length,
    `credits: q X-Total-Count ${credHit.headers.get('X-Total-Count')} != whole-ledger match ${openMatch.length}`);
  check(Number(credHit.headers.get('X-Total-Outstanding')) === Number(sumOutstanding),
    'credits: a search must not shrink the unpaid KPI');
  const credSearched = await fetchAll(`/api/credits?q=${encodeURIComponent(cNeedle)}`, { page: 7 });
  const idSet = (rows) => rows.map(c => c.id).sort((a, b) => a - b).join(',');
  check(!credSearched.error, `credits: q page walk failed (${credSearched.error})`);
  check(idSet(credSearched.rows) === idSet(openMatch),
    `credits: paged q results differ from the whole-ledger match (${credSearched.rows.length} vs ${openMatch.length})`);
  check(credSearched.rows.every(c => !c.settled_at), 'credits: q must keep the open-only scope');

  /* Order history: same proof against the four columns the route searches. */
  const hNeedle = 'PT-05';
  const histBase = `/api/orders/history?from=${today}&to=${today}`;
  const histAll = await fetchAll(histBase);
  check(!histAll.error, `orders/history: unfiltered walk failed (${histAll.error})`);
  const histMatch = histAll.rows.filter(o => lower(o.order_no).includes(lower(hNeedle))
    || lower(o.customer_name).includes(lower(hNeedle)) || lower(o.table_name).includes(lower(hNeedle)));
  check(histMatch.length > 9, `orders/history: the seed search must span more than one page (got ${histMatch.length})`);
  const histSearched = await fetchAll(`${histBase}&q=${encodeURIComponent(hNeedle)}`, { page: 9 });
  check(!histSearched.error, `orders/history: q page walk failed (${histSearched.error})`);
  check(idSet(histSearched.rows) === idSet(histMatch),
    `orders/history: paged q results differ from the whole-range match (${histSearched.rows.length} vs ${histMatch.length})`);
  const histHit = await raw(`${histBase}&q=${encodeURIComponent(hNeedle)}&limit=3&offset=0`, token);
  check(Number(histHit.headers.get('X-Total-Count')) === histMatch.length,
    `orders/history: q X-Total-Count ${histHit.headers.get('X-Total-Count')} != ${histMatch.length}`);

  /* Goods receipts: a supplier-name search must be visible to X-Total-Count too, which is only
     true if the count query carries the same joins the page searches. */
  const gNeedle = 'PTGRN-01';
  const hasG = (v) => lower(v).includes(lower(gNeedle));
  const grnAll = await fetchAll('/api/goods-receipts', { page: 250, rowsOf: 'receipts' });
  check(!grnAll.error, `goods-receipts: unfiltered walk failed (${grnAll.error})`);
  const grnMatch = grnAll.rows.filter(g => hasG(g.grn_no) || hasG(g.supplier_name) || hasG(g.invoice_no) || hasG(g.po_no));
  check(grnMatch.length > 7, `goods-receipts: the seed search must span more than one page (got ${grnMatch.length})`);
  const grnHit = await raw(`/api/goods-receipts?q=${encodeURIComponent(gNeedle)}&limit=3&offset=0`, token);
  check(Array.isArray(grnHit.data.receipts), `goods-receipts: q must keep the {receipts:[…]} shape`);
  check(grnHit.data.receipts.length === Math.min(3, grnMatch.length),
    `goods-receipts: q page returned ${grnHit.data.receipts.length} rows, expected ${Math.min(3, grnMatch.length)}`);
  check(Number(grnHit.headers.get('X-Total-Count')) === grnMatch.length,
    `goods-receipts: q X-Total-Count ${grnHit.headers.get('X-Total-Count')} != whole-ledger match ${grnMatch.length}`);
  const grnSearched = await fetchAll(`/api/goods-receipts?q=${encodeURIComponent(gNeedle)}`, { page: 7, rowsOf: 'receipts' });
  check(!grnSearched.error, `goods-receipts: q page walk failed (${grnSearched.error})`);
  check(idSet(grnSearched.rows) === idSet(grnMatch),
    `goods-receipts: paged q results differ from the whole-ledger match (${grnSearched.rows.length} vs ${grnMatch.length})`);
  const supNeedle = 'PT Supplier 3';
  const hasS = (v) => lower(v).includes(lower(supNeedle));
  const grnSup = await raw(`/api/goods-receipts?q=${encodeURIComponent(supNeedle)}&limit=500`, token);
  const grnSupWant = grnAll.rows.filter(g => hasS(g.grn_no) || hasS(g.supplier_name)
    || hasS(g.invoice_no) || hasS(g.po_no));
  check(grnSupWant.length > 0, 'goods-receipts: the seed supplier name must match some receipts');
  check(Number(grnSup.headers.get('X-Total-Count')) === grnSupWant.length,
    `goods-receipts: supplier-name q X-Total-Count ${grnSup.headers.get('X-Total-Count')} != ${grnSupWant.length}`);
  check(grnSup.data.receipts.every(g => hasS(g.supplier_name) || hasS(g.grn_no)
    || hasS(g.invoice_no) || hasS(g.po_no)), 'goods-receipts: supplier-name q returned a non-matching row');

  /* ---------- expenses: totals describe the whole range, not the page ---------- */
  const expRange = `/api/expenses?from=${today}&to=${today}`;
  const expSmall = await raw(`${expRange}&limit=25&offset=0`, token);
  /* Aggregates replayed row by row in JavaScript, so the SQL shape cannot cancel itself out. */
  const expRows = dbNow.prepare(`
    SELECT amount, method, category FROM expenses
    WHERE COALESCE(NULLIF(spent_on, ''), date(created_at)) = ?
  `).all(today);
  const expExpect = {
    count: expRows.length,
    total: expRows.reduce((s, e) => s + Number(e.amount || 0), 0),
    cash: expRows.reduce((s, e) => s + (e.method === 'cash' ? Number(e.amount || 0) : 0), 0),
    bank: expRows.reduce((s, e) => s + (e.method === 'cash' ? 0 : Number(e.amount || 0)), 0),
    byCategory: [...expRows.reduce((m, e) => {
      const key = e.category ?? '';
      m.set(key, (m.get(key) || 0) + Number(e.amount || 0));
      return m;
    }, new Map()).entries()]
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => String(a.category).localeCompare(String(b.category))),
  };
  check(expSmall.data.rows.length === 25, `expenses: page size 25 requested, got ${expSmall.data.rows.length}`);
  check(expSmall.data.count === expExpect.count, `expenses: count must be the whole range (${expSmall.data.count} vs ${expExpect.count})`);
  check(expSmall.data.total === expExpect.total, `expenses: total ${expSmall.data.total} != SQL ${expExpect.total}`);
  check(expSmall.data.cash === expExpect.cash, `expenses: cash ${expSmall.data.cash} != SQL ${expExpect.cash}`);
  check(expSmall.data.bank === expExpect.bank, `expenses: bank ${expSmall.data.bank} != SQL ${expExpect.bank}`);
  const apiByCat = [...expSmall.data.byCategory].sort((a, b) => String(a.category).localeCompare(String(b.category)));
  check(JSON.stringify(apiByCat) === JSON.stringify(expExpect.byCategory),
    `expenses: byCategory mismatch ${JSON.stringify(apiByCat)} vs ${JSON.stringify(expExpect.byCategory)}`);

  /* tier filter must be server side so a page cannot come back empty by accident */
  const gold = await raw('/api/customers?tier=gold&limit=1000', token);
  const goldCount = dbNow.prepare("SELECT COUNT(*) AS c FROM customers WHERE COALESCE(NULLIF(tier,''), 'normal') = 'gold'").get().c;
  check(gold.data.length === goldCount && Number(gold.headers.get('X-Total-Count')) === goldCount,
    `customers: tier=gold filter ${gold.data.length}/${gold.headers.get('X-Total-Count')} != SQL ${goldCount}`);
  const q = await raw('/api/customers?q=Member+01&limit=1000', token);
  const qCount = dbNow.prepare("SELECT COUNT(*) AS c FROM customers WHERE name LIKE '%Member 01%' OR phone LIKE '%Member 01%'").get().c;
  check(q.data.length === qCount, `customers: q filter ${q.data.length} != SQL ${qCount}`);

  /* ---------- reports summary: subqueries must match an id-list join ---------- */
  dbNow.close();
  const rd = new DatabaseSync(path.join(tmp, 'data', 'pos.db'), { readOnly: true });
  rd.exec('CREATE TEMP TABLE rep_ids(id INTEGER PRIMARY KEY)');
  rd.prepare("INSERT INTO rep_ids(id) SELECT id FROM orders WHERE status='paid' AND date(closed_at)=?").run(today);
  const summary = await raw(`/api/reports/summary?date=${today}`, token);
  check(summary.status === 200, `reports summary HTTP ${summary.status}`);
  const idCount = rd.prepare('SELECT COUNT(*) AS c FROM rep_ids').get().c;
  check(idCount === 1005, `reports: expected 1005 paid bills, temp table has ${idCount}`);
  check(summary.data.orderCount === idCount, `reports: orderCount ${summary.data.orderCount} != ${idCount}`);

  /* Scalar fields replayed in plain JavaScript, with no IN list and no subquery at all. */
  const bills = rd.prepare("SELECT total, subtotal, discount, tax, service, closed_at FROM orders WHERE status='paid' AND date(closed_at)=?").all(today);
  const add = (k) => bills.reduce((s, o) => s + Number(o[k] || 0), 0);
  const jsNetSales = bills.reduce((s, o) => s + Number(o.subtotal) - Number(o.discount), 0);
  check(summary.data.total === add('total'), `reports: total ${summary.data.total} != JS ${add('total')}`);
  check(summary.data.discount === add('discount'), `reports: discount ${summary.data.discount} != JS ${add('discount')}`);
  check(summary.data.netSales === jsNetSales, `reports: netSales ${summary.data.netSales} != JS ${jsNetSales}`);
  check(summary.data.avg === Math.round(add('total') / bills.length), `reports: avg ${summary.data.avg}`);
  check(summary.data.profit === jsNetSales - Number(summary.data.cost), 'reports: profit must be netSales - cost');
  check(JSON.stringify(summary.data.tax) === JSON.stringify(add('tax')) && summary.data.service === add('service'),
    'reports: tax/service must still be the bill sums');

  const hourMap = new Map();
  for (const o of bills) {
    const hour = String(o.closed_at).slice(11, 13);
    const row = hourMap.get(hour) || { hour, orders: 0, amount: 0 };
    row.orders += 1;
    row.amount += Number(o.total);
    hourMap.set(hour, row);
  }
  const jsHour = [...hourMap.values()].sort((a, b) => a.hour.localeCompare(b.hour));
  check(JSON.stringify(summary.data.byHour) === JSON.stringify(jsHour),
    `reports: byHour mismatch\n  api ${JSON.stringify(summary.data.byHour)}\n  js  ${JSON.stringify(jsHour)}`);

  const jsExpenses = rd.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS amount FROM expenses
    WHERE COALESCE(NULLIF(spent_on, ''), date(created_at)) = ?
  `).get(today).amount;
  check(Number(summary.data.expenses) === Number(jsExpenses), `reports: expenses ${summary.data.expenses} != ${jsExpenses}`);
  check(Number(summary.data.creditOutstanding) === Number(sumOutstanding), 'reports: creditOutstanding must match the ledger sum');

  const expByMethod = rd.prepare(`
    SELECT p.method, COALESCE(m.name, p.method) AS method_name, SUM(p.amount) AS amount, COUNT(*) AS count
    FROM payments p LEFT JOIN payment_methods m ON m.code = p.method
    JOIN rep_ids x ON x.id = p.order_id GROUP BY p.method, m.name ORDER BY amount DESC
  `).all();
  check(JSON.stringify(summary.data.byMethod) === JSON.stringify(expByMethod),
    `reports: byMethod mismatch\n  api ${JSON.stringify(summary.data.byMethod)}\n  db  ${JSON.stringify(expByMethod)}`);

  const expTop = rd.prepare(`
    SELECT name, SUM(qty) AS qty, SUM(price*qty) AS amount FROM order_items
    WHERE status != 'cancelled' AND order_id IN (SELECT id FROM rep_ids)
    GROUP BY name ORDER BY qty DESC LIMIT 10
  `).all();
  check(JSON.stringify(summary.data.topItems) === JSON.stringify(expTop), 'reports: topItems mismatch');

  const expHour = rd.prepare(`
    SELECT substr(closed_at,12,2) AS hour, COUNT(*) AS orders, SUM(total) AS amount
    FROM orders WHERE id IN (SELECT id FROM rep_ids) GROUP BY hour ORDER BY hour
  `).all();
  check(JSON.stringify(summary.data.byHour) === JSON.stringify(expHour), 'reports: byHour mismatch');

  const expCost = rd.prepare(`
    SELECT COALESCE(SUM(COALESCE(m.cost, 0) * oi.qty), 0) AS cost,
           COALESCE(SUM(CASE WHEN m.id IS NULL OR COALESCE(m.cost, 0) <= 0 THEN 1 ELSE 0 END), 0) AS missing
    FROM order_items oi
    LEFT JOIN menu_items m ON m.id = oi.item_id OR (oi.item_id IS NULL AND m.name = oi.name)
    WHERE oi.status != 'cancelled' AND oi.order_id IN (SELECT id FROM rep_ids)
  `).get();
  check(Number(summary.data.cost) === Number(expCost.cost), `reports: cost ${summary.data.cost} != ${expCost.cost}`);
  check(Number(summary.data.costMissing) === Number(expCost.missing), `reports: costMissing ${summary.data.costMissing} != ${expCost.missing}`);

  const expAlc = rd.prepare(`
    SELECT COALESCE(SUM(oi.price * oi.qty), 0) AS amount, COALESCE(SUM(oi.qty), 0) AS qty
    FROM order_items oi JOIN menu_items m ON m.id = oi.item_id
    WHERE oi.status != 'cancelled' AND m.is_alcohol = 1 AND oi.order_id IN (SELECT id FROM rep_ids)
  `).get();
  check(Number(summary.data.alcoholSales) === Number(expAlc.amount), `reports: alcoholSales ${summary.data.alcoholSales} != ${expAlc.amount}`);
  check(Number(summary.data.alcoholQty) === Number(expAlc.qty), `reports: alcoholQty ${summary.data.alcoholQty} != ${expAlc.qty}`);

  const emptyDay = await raw('/api/reports/summary?date=2019-01-02', token);
  check(emptyDay.status === 200 && emptyDay.data.orderCount === 0, 'reports: an empty day must still answer 200');
  check(Array.isArray(emptyDay.data.byMethod) && emptyDay.data.byMethod.length === 0, 'reports: empty day byMethod must be []');
  check(emptyDay.data.cost === 0 && emptyDay.data.costMissing === 0, 'reports: empty day cost must be 0/0');
  check(emptyDay.data.alcoholSales === 0 && emptyDay.data.alcoholQty === 0, 'reports: empty day alcohol must be 0/0');
  rd.close();

  /* ---------- headers reachable the way the client reads them ---------- */
  const expose = await raw('/api/customers?limit=1', token);
  check((expose.headers.get('access-control-expose-headers') || '').includes('X-Total-Count'),
    `exposed headers missing: ${expose.headers.get('access-control-expose-headers')}`);

  /* ---------- legacy callers that never read headers ---------- */
  const ordersList = await raw('/api/orders', token);
  check(ordersList.status === 200 && Array.isArray(ordersList.data), 'GET /api/orders must stay a bare array');
  const histLegacy = await raw(`/api/orders/history?from=${today}&to=${today}&limit=5`, token);
  check(Array.isArray(histLegacy.data) && histLegacy.data.length === 5,
    `orders/history must stay a bare array, got ${typeof histLegacy.data}`);
  const supList = await raw('/api/suppliers', token);
  check(Array.isArray(supList.data?.suppliers), `GET /api/suppliers payload changed: ${JSON.stringify(supList.data).slice(0, 80)}`);
} catch (e) {
  failed += 1;
  console.error(`  FAIL fatal: ${e?.stack || e}`);
} finally {
  server.kill();
  await new Promise(r => { if (server.exitCode !== null) return r(); server.once('exit', () => r()); setTimeout(r, 2000); });
  /* Windows keeps the WAL handle alive for a moment after the child exits. */
  for (let i = 0; i < 20; i++) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); break; } catch { await sleep(250); }
  }
}

console.log(`\n=== PAGINATION VERIFY: ${failed}/${passed + failed} failing ===`);
process.exit(failed ? 1 : 0);
