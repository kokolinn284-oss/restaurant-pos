import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-smoke-'));
const dataDir = path.join(tmp, 'data');
const backupDir = path.join(tmp, 'backups');
const port = 3800 + Math.floor(Math.random() * 150);
const base = `http://127.0.0.1:${port}`;

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), POS_DATA_DIR: dataDir, POS_BACKUP_DIR: backupDir },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

const assert = (cond, message) => { if (!cond) throw new Error(message); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Server did not start.\n${serverLog}`);
}

async function req(p, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

const ymd = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const login = async (pin) => {
  const r = await req('/api/auth/login', { method: 'POST', body: { pin } });
  assert(r.status === 200 && r.data.token, `login failed for PIN ${pin}: ${r.status} ${JSON.stringify(r.data)}`);
  return r.data.token;
};

try {
  await waitForServer();

  assert((await req('/api/bootstrap')).status === 401, 'bootstrap must require auth');
  assert((await req('/api/bootstrap', { token: 'forged' })).status === 401, 'forged token must fail');

  const owner = await login('1234');
  const cashier = await login('1111');
  assert((await req('/api/shifts/open', { method: 'POST', token: cashier, body: { opening_cash: 10000 } })).status === 200, 'cashier should open shift');
  const boot = await req('/api/bootstrap', { token: owner });
  assert(boot.status === 200, 'owner bootstrap failed');
  assert(boot.data.tables.length > 0 && boot.data.items.length > 0, 'seed data missing');
  assert(typeof boot.data.lowStockCount === 'number', 'low stock count missing');
  const withImages = boot.data.items.filter(i => i.image);
  assert(withImages.length === boot.data.items.length, `menu images missing: ${boot.data.items.filter(i => !i.image).map(i => i.name).join(', ')}`);
  assert(withImages.every(i => i.image.startsWith('/menu/')), 'menu image path wrong');
  const imgRes = await fetch(base + withImages[0].image);
  assert(imgRes.status === 200 && (imgRes.headers.get('content-type') || '').includes('image/webp'), 'menu image file not served');

  /* ---- upload: the picker's compressed payload, the server guards, and the CSP split ---- */
  const docCsp = (await fetch(base + '/api/health')).headers.get('content-security-policy') || '';
  assert(docCsp.includes("img-src 'self' data: blob: https:"), `document CSP must allow https images: ${docCsp}`);

  // A real 1x1 JPEG (FF D8 FF) and a RIFF/WEBP stub — what canvas.toDataURL produces, shrunk.
  const TINY_JPEG = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==';
  const TINY_WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8 '), Buffer.alloc(8)]).toString('base64');

  const upJpg = await req('/api/upload', { method: 'POST', token: owner, body: { data: `data:image/jpeg;base64,${TINY_JPEG}`, filename: 'dish.jpg' } });
  assert(upJpg.status === 200 && /^\/uploads\/img_\d+_[0-9a-f]{8}\.jpg$/.test(upJpg.data.url || ''), `jpeg upload failed: ${upJpg.status} ${JSON.stringify(upJpg.data)}`);
  const upWebp = await req('/api/upload', { method: 'POST', token: owner, body: { data: `data:image/webp;base64,${TINY_WEBP}` } });
  assert(upWebp.status === 200 && /\.webp$/.test(upWebp.data.url || ''), `webp upload failed: ${upWebp.status} ${JSON.stringify(upWebp.data)}`);

  const served = await fetch(base + upWebp.data.url);
  assert(served.status === 200 && (served.headers.get('content-type') || '').includes('image/webp'), 'uploaded webp not served');
  const uploadCsp = served.headers.get('content-security-policy') || '';
  assert(uploadCsp.includes("img-src 'self'") && !uploadCsp.includes('https:'), `/uploads mount must keep its stricter CSP: ${uploadCsp}`);

  const upBig = await req('/api/upload', { method: 'POST', token: owner, body: { data: `data:image/png;base64,${Buffer.alloc(6 * 1024 * 1024, 7).toString('base64')}` } });
  assert(upBig.status === 400 && upBig.data.error === 'ပုံအရွယ်အစား 5MB ထက် မကျော်ရပါ', `oversize upload must 400: ${upBig.status} ${JSON.stringify(upBig.data)}`);
  const upFake = await req('/api/upload', { method: 'POST', token: owner, body: { data: `data:image/png;base64,${Buffer.from('not an image at all..........').toString('base64')}` } });
  assert(upFake.status === 400 && upFake.data.error === 'ပုံဖိုင် အစစ်အမှန် မဟုတ်ပါ', `forged magic must 400: ${upFake.status} ${JSON.stringify(upFake.data)}`);
  const upGif = await req('/api/upload', { method: 'POST', token: owner, body: { data: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' } });
  assert(upGif.status === 400 && upGif.data.error === 'PNG, JPG, WebP ပုံများကိုသာ တင်နိုင်ပါသည်', `gif must be refused by the allow-list: ${upGif.status}`);
  const upShape = await req('/api/upload', { method: 'POST', token: owner, body: { data: 'not-a-data-uri' } });
  assert(upShape.status === 400 && upShape.data.error === 'မှားယွင်းသော ပုံဖော်မတ် ဖြစ်နေပါသည်', `bad payload shape must 400: ${upShape.status}`);
  assert((await req('/api/upload', { method: 'POST', body: { data: `data:image/jpeg;base64,${TINY_JPEG}` } })).status === 401, 'upload must require auth');
  assert((await req('/api/upload', { method: 'POST', token: cashier, body: { data: `data:image/jpeg;base64,${TINY_JPEG}` } })).status === 403, 'cashier must not upload');

  const imgItem = boot.data.items.find(i => i.id);
  const originalImage = imgItem.image;
  const patched = await req(`/api/items/${imgItem.id}`, { method: 'PATCH', token: owner, body: { image: upJpg.data.url } });
  assert(patched.status === 200, `image patch failed: ${patched.status} ${JSON.stringify(patched.data)}`);
  const afterBoot = await req('/api/bootstrap', { token: owner });
  const savedImage = afterBoot.data.items.find(i => i.id === imgItem.id).image;
  assert(savedImage === upJpg.data.url && !savedImage.startsWith('data:'), `item image must be the uploaded path: ${savedImage}`);
  await req(`/api/items/${imgItem.id}`, { method: 'PATCH', token: owner, body: { image: originalImage } });

  const dbPath = path.join(dataDir, 'pos.db');
  const ro = new DatabaseSync(dbPath, { readOnly: true });
  const pin = ro.prepare("SELECT pin FROM staff WHERE role = 'owner'").get().pin;
  ro.close();
  assert(String(pin).startsWith('scrypt$'), 'PIN is not hashed');

  const table = boot.data.tables.find(t => !t.order_id);
  assert(table, 'no free table');
  const created = await req('/api/orders', {
    method: 'POST', token: owner, body: { type: 'dine_in', tableId: table.id, guests: 2 }
  });
  assert(created.status === 200 && created.data.id, 'order create failed');
  const orderId = created.data.id;

  /* pick a dish that actually has a recipe so the stock ledger can be asserted */
  const roRecipe = new DatabaseSync(dbPath, { readOnly: true });
  const recipeMenuIds = new Set(roRecipe.prepare('SELECT DISTINCT menu_item_id AS id FROM recipe_items').all().map(r => r.id));
  roRecipe.close();
  const item = boot.data.items.find(i => i.available && recipeMenuIds.has(i.id));
  assert(item, 'no available item with a recipe');
  const added = await req(`/api/orders/${orderId}/items`, {
    method: 'POST', token: owner, body: { itemId: item.id, qty: 2 }
  });
  assert(added.status === 200, 'add item failed');

  // ---- a till tap is a quantity, not a line: same dish + same note folds into one row ----
  // ---- a caller-supplied price must never beat the menu price (and still merges) ----
  const tampered = await req(`/api/orders/${orderId}/items`, {
    method: 'POST', token: owner, body: { itemId: item.id, qty: 1, price: 1 }
  });
  assert(tampered.status === 200 && tampered.data.price === item.price && tampered.data.adjusted === true
      && tampered.data.merged === true && tampered.data.qty === 3,
    `same dish + same note must merge into the qty-2 row: ${JSON.stringify(tampered.data)}`);
  const tamperDetail = await req(`/api/orders/${orderId}`, { token: owner });
  const tamperLine = tamperDetail.data.items.find(i => i.id === tampered.data.id);
  assert(tamperLine && tamperLine.qty === 3 && tamperLine.price === item.price, 'stored line must carry the menu price');
  const noted = await req(`/api/orders/${orderId}/items`, {
    method: 'POST', token: owner, body: { itemId: item.id, qty: 1, note: 'အစပ်နည်း' }
  });
  assert(noted.status === 200 && noted.data.merged === false, 'a different note must stay its own row');
  const afterNote = await req(`/api/orders/${orderId}`, { token: owner });
  assert(afterNote.data.items.filter(i => i.status !== 'cancelled').length === 2, 'merge must keep differing lines apart');
  const auditDb = new DatabaseSync(dbPath, { readOnly: true });
  const audited = auditDb.prepare("SELECT * FROM audit_logs WHERE action = 'price_override' ORDER BY id DESC LIMIT 1").get();
  auditDb.close();
  assert(audited && audited.amount === 1, 'an ignored client price must be written to the audit log');
  assert((await req(`/api/order-items/${tamperLine.id}`, { method: 'PATCH', token: owner, body: { qty: 5000 } })).status === 400,
    'line qty must be bounded on patch');
  assert((await req(`/api/order-items/${noted.data.id}`, { method: 'DELETE', token: owner })).status === 200, 'cleanup noted line');
  assert((await req(`/api/orders/${orderId}/items`, { method: 'POST', token: owner, body: { itemId: item.id, qty: 5000 } })).status === 400,
    'absurd qty must be rejected');
  // ---- audit log screen API ----
  const auditList = await req('/api/audit-logs?from=2000-01-01&to=2100-01-01', { token: owner });
  assert(auditList.status === 200 && auditList.data.total >= 1, 'audit log must list entries');
  assert(auditList.data.rows.some(r => r.action === 'price_override' && r.actor_name), 'price_override must appear with its actor');
  const onlyOverrides = await req('/api/audit-logs?from=2000-01-01&to=2100-01-01&action=price_override', { token: owner });
  assert(onlyOverrides.status === 200 && onlyOverrides.data.rows.every(r => r.action === 'price_override'), 'action filter must hold');
  assert((await req('/api/audit-logs', { token: cashier })).status === 403, 'cashier must not read the audit log');

  assert((await req(`/api/orders/${orderId}/items`, { method: 'POST', token: owner, body: { name: 'free lunch', price: 1e12 } })).status === 400,
    'absurd manual price must be rejected');

  const sent = await req(`/api/orders/${orderId}/send-kitchen`, { method: 'POST', token: owner });
  assert(sent.status === 200 && Array.isArray(sent.data.warnings), 'send kitchen failed');

  const ledger = new DatabaseSync(dbPath, { readOnly: true });
  const saleMove = ledger.prepare("SELECT * FROM stock_moves WHERE ref_type = 'order' ORDER BY id DESC LIMIT 1").get();
  ledger.close();
  assert(saleMove && saleMove.qty < 0 && saleMove.balance_after !== null, 'sale must post a signed stock move with a balance');

  const beforePay = await req(`/api/orders/${orderId}`, { token: owner });
  /* the unpaid total is the subtotal; tax/service are added at payment time, like the PayModal */
  const taxRate = Number(boot.data.settings.tax_rate || 0);
  const serviceRate = Number(boot.data.settings.service_rate || 0);
  const subtotal = beforePay.data.total;
  assert(subtotal > 0, 'order total should be positive');
  const total = subtotal + Math.round(subtotal * taxRate / 100) + Math.round(subtotal * serviceRate / 100);
  const cashPart = Math.floor(total / 2);
  const paid = await req(`/api/orders/${orderId}/pay`, {
    method: 'POST', token: owner,
    body: {
      payments: [
        { method: 'cash', amount: cashPart },
        { method: 'kbzpay', amount: total - cashPart }
      ]
    }
  });
  assert(paid.status === 200, `split payment failed: ${JSON.stringify(paid.data)}`);
  const afterPay = await req(`/api/orders/${orderId}`, { token: owner });
  assert(afterPay.data.status === 'paid', 'order should be paid');
  assert(afterPay.data.payments.length === 2, 'split payment rows missing');

  const date = ymd();
  const history = await req(`/api/orders/history?from=${date}&to=${date}&q=${afterPay.data.order_no}`, { token: owner });
  assert(history.status === 200 && history.data.length === 1, 'order history lookup failed');

  const summary = await req(`/api/reports/summary?date=${date}`, { token: owner });
  assert(summary.data.orderCount === 1, 'report order count wrong');
  assert(typeof summary.data.cost === 'number' && summary.data.cost >= 0, 'report cost missing');
  assert(summary.data.profit === summary.data.netSales - summary.data.cost, 'report profit mismatch');
  const staffReport = await req(`/api/reports/staff?from=${date}&to=${date}`, { token: owner });
  assert(staffReport.status === 200 && staffReport.data.length === 1 && staffReport.data[0].orders === 1, 'staff report failed');
  const dishReport = await req(`/api/reports/items?from=${date}&to=${date}`, { token: owner });
  assert(dishReport.status === 200 && typeof dishReport.data[0].cost === 'number', 'dish cost missing');

  const backup = await fetch(`${base}/api/backup`, { headers: { Authorization: `Bearer ${owner}` } });
  assert(backup.status === 200, 'owner backup failed');

  // table move + merge
  const freeA = boot.data.tables.find(t => !t.order_id);
  const freeB = boot.data.tables.find(t => !t.order_id && t.id !== freeA.id);
  const freeC = boot.data.tables.find(t => !t.order_id && t.id !== freeA.id && t.id !== freeB.id);
  assert(freeA && freeB && freeC, 'need three free tables');
  const billA = await req('/api/orders', { method: 'POST', token: owner, body: { type: 'dine_in', tableId: freeA.id, guests: 2 } });
  const billB = await req('/api/orders', { method: 'POST', token: owner, body: { type: 'dine_in', tableId: freeB.id, guests: 2 } });
  await req(`/api/orders/${billA.data.id}/items`, { method: 'POST', token: owner, body: { itemId: item.id, qty: 1 } });
  await req(`/api/orders/${billB.data.id}/items`, { method: 'POST', token: owner, body: { itemId: item.id, qty: 2 } });
  const moved = await req(`/api/orders/${billA.data.id}/move`, { method: 'POST', token: owner, body: { tableId: freeB.id } });
  assert(moved.status === 400, `move onto busy table must fail: ${moved.status}`);
  const movedOk = await req(`/api/orders/${billA.data.id}/move`, { method: 'POST', token: owner, body: { tableId: freeC.id } });
  assert(movedOk.status === 200, 'move to free table failed');
  const movedTables = (await req('/api/bootstrap', { token: owner })).data.tables;
  assert(movedTables.find(t => t.id === freeC.id)?.order_id === billA.data.id, 'table move not applied');
  const merged = await req(`/api/orders/${billA.data.id}/merge`, { method: 'POST', token: owner, body: { intoId: billB.data.id } });
  assert(merged.status === 200, `merge failed: ${JSON.stringify(merged.data)}`);
  const mergedBill = await req(`/api/orders/${billB.data.id}`, { token: owner });
  assert(mergedBill.data.items.length === 2 && mergedBill.data.total > 0, 'merge did not move items');
  const mergedSource = await req(`/api/orders/${billA.data.id}`, { token: owner });
  assert(mergedSource.data.status === 'void', 'merged source should be void');
  await req(`/api/orders/${billB.data.id}/void`, { method: 'POST', token: owner });

  // cancelling a kitchen-sent item needs a reason and returns stock
  const cancelOrder = await req('/api/orders', { method: 'POST', token: owner, body: { type: 'takeaway' } });
  const cancelAdd = await req(`/api/orders/${cancelOrder.data.id}/items`, { method: 'POST', token: owner, body: { itemId: item.id, qty: 2 } });
  await req(`/api/orders/${cancelOrder.data.id}/send-kitchen`, { method: 'POST', token: owner });
  const noReason = await req(`/api/order-items/${cancelAdd.data.id}`, { method: 'PATCH', token: owner, body: { status: 'cancelled' } });
  assert(noReason.status === 400, 'cancel without reason must fail');
  const cancelled = await req(`/api/order-items/${cancelAdd.data.id}`, {
    method: 'PATCH', token: owner, body: { status: 'cancelled', reason: 'customer changed mind' }
  });
  assert(cancelled.status === 200, 'cancel with reason failed');
  const cancelDetail = await req(`/api/orders/${cancelOrder.data.id}`, { token: owner });
  const cancelledItem = cancelDetail.data.items.find(i => i.id === cancelAdd.data.id);
  assert(cancelledItem.status === 'cancelled' && cancelledItem.cancel_reason === 'customer changed mind', 'cancel reason not saved');
  assert(cancelDetail.data.total === 0, 'cancelled item still in total');
  await req(`/api/orders/${cancelOrder.data.id}/void`, { method: 'POST', token: owner });

  // loyalty points redemption
  const pointCust = boot.data.customers[0];
  await req(`/api/customers/${pointCust.id}`, { method: 'PATCH', token: owner, body: { points: 500 } });
  const pointOrder = await req('/api/orders', { method: 'POST', token: owner, body: { type: 'takeaway' } });
  await req(`/api/orders/${pointOrder.data.id}/items`, { method: 'POST', token: owner, body: { itemId: item.id, qty: 1 } });
  const pointBefore = await req(`/api/orders/${pointOrder.data.id}`, { token: owner });
  const pSub = pointBefore.data.total;
  const pointTotal = pSub + Math.round(pSub * taxRate / 100) + Math.round(pSub * serviceRate / 100);
  const pointPay = await req(`/api/orders/${pointOrder.data.id}/pay`, {
    method: 'POST', token: owner,
    body: { customerId: pointCust.id, pointsUsed: 200, payments: [{ method: 'cash', amount: pointTotal - 200 }] }
  });
  assert(pointPay.status === 200, `points payment failed: ${JSON.stringify(pointPay.data)}`);
  const pointAfter = await req(`/api/orders/${pointOrder.data.id}`, { token: owner });
  assert(pointAfter.data.points_used === 200 && pointAfter.data.points_amount === 200, 'points usage not recorded');
  assert(pointAfter.data.total === pointTotal - 200, 'points did not reduce total');
  const custAfter = (await req('/api/bootstrap', { token: owner })).data.customers.find(c => c.id === pointCust.id);
  const earned = Math.floor(pointAfter.data.total / 1000) * Number(boot.data.settings.points_per_1000 || 0);
  assert(custAfter.points === 500 - 200 + earned, `points balance wrong: ${custAfter.points}`);

  // ---- auto-credit: partial payment opens a debt, 100% credit is allowed, repay + undo move shift cash ----
  const sseTypes = new Set();
  const sseCtrl = new AbortController();
  (async () => {
    try {
      const es = await fetch(`${base}/api/events?token=${owner}`, { signal: sseCtrl.signal });
      const reader = es.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        for (const m of buf.matchAll(/data: (.*)\n/g)) {
          try { sseTypes.add(JSON.parse(m[1]).type); } catch {}
        }
        buf = buf.slice(buf.lastIndexOf('\n') + 1);
      }
    } catch {}
  })();
  await sleep(300);

  const creditCust = boot.data.customers.find(c => c.id !== pointCust.id) || pointCust;
  const mkCreditOrder = async (qty) => {
    const id = (await req('/api/orders', { method: 'POST', token: owner, body: { type: 'takeaway' } })).data.id;
    await req(`/api/orders/${id}/items`, { method: 'POST', token: owner, body: { itemId: item.id, qty } });
    const sub = (await req(`/api/orders/${id}`, { token: owner })).data.total;
    return { id, full: sub + Math.round(sub * taxRate / 100) + Math.round(sub * serviceRate / 100) };
  };

  const noCust = await mkCreditOrder(1);
  const noCustPay = await req(`/api/orders/${noCust.id}/pay`, {
    method: 'POST', token: owner,
    body: { customerId: null, payments: [
      { method: 'cash', amount: Math.floor(noCust.full / 2) },
      { method: 'credit', amount: noCust.full - Math.floor(noCust.full / 2) }
    ] }
  });
  assert(noCustPay.status === 400 && noCustPay.data.error === 'အကြွေးအတွက် အဖွဲ့ဝင် ရွေးချယ်ပါ',
    `partial pay without a customer must be blocked: ${JSON.stringify(noCustPay.data)}`);

  const shiftBeforeCredit = (await req('/api/shifts/current', { token: cashier })).data;
  const partial = await mkCreditOrder(2);
  const creditCashPart = Math.floor(partial.full * 0.6);
  const shortfall = partial.full - creditCashPart;
  const partialPay = await req(`/api/orders/${partial.id}/pay`, {
    method: 'POST', token: owner,
    body: { customerId: creditCust.id, payments: [
      { method: 'cash', amount: creditCashPart },
      { method: 'credit', amount: shortfall }
    ] }
  });
  assert(partialPay.status === 200, `partial+credit pay failed: ${JSON.stringify(partialPay.data)}`);
  const partialAfter = await req(`/api/orders/${partial.id}`, { token: owner });
  assert(partialAfter.data.status === 'paid', 'partial+credit order should be paid');
  assert(partialAfter.data.payments.length === 2, 'partial+credit must store cash and credit rows');
  assert(partialAfter.data.payments.some(p => p.method === 'cash' && Math.round(Number(p.amount)) === creditCashPart), 'cash part wrong');
  assert(partialAfter.data.payments.some(p => p.method === 'credit' && Math.round(Number(p.amount)) === shortfall), 'auto credit row wrong');
  await sleep(250);
  assert(sseTypes.has('credits') && sseTypes.has('shifts'), `credit payment must broadcast credits and shifts, saw: ${[...sseTypes].join(',')}`);
  const cRow = (await req('/api/credits', { token: owner })).data.find(c => c.order_id === partial.id);
  assert(cRow && Math.round(Number(cRow.amount)) === shortfall && cRow.customer_id === creditCust.id && Math.round(Number(cRow.paid)) === 0,
    `credits row wrong: ${JSON.stringify(cRow)}`);
  const shiftMidCredit = (await req('/api/shifts/current', { token: cashier })).data;
  assert(Math.round(Number(shiftMidCredit.cash)) === Math.round(Number(shiftBeforeCredit.cash)) + creditCashPart,
    'shift cash must count only the cash part of a partial payment');
  assert(Math.round(Number(shiftMidCredit.creditCash)) === Math.round(Number(shiftBeforeCredit.creditCash)),
    'the credit part must not enter shift cash before repayment');

  const fullCred = await mkCreditOrder(1);
  const fullCredPay = await req(`/api/orders/${fullCred.id}/pay`, {
    method: 'POST', token: owner,
    body: { customerId: creditCust.id, payments: [{ method: 'credit', amount: fullCred.full }] }
  });
  assert(fullCredPay.status === 200, `100% credit pay failed: ${JSON.stringify(fullCredPay.data)}`);
  const fRow = (await req('/api/credits', { token: owner })).data.find(c => c.order_id === fullCred.id);
  assert(fRow && Math.round(Number(fRow.amount)) === fullCred.full && Math.round(Number(fRow.paid)) === 0,
    `100% credit row wrong: ${JSON.stringify(fRow)}`);

  const repay = await req(`/api/credits/${cRow.id}/pay`, {
    method: 'POST', token: cashier, body: { amount: shortfall, method: 'cash' }
  });
  assert(repay.status === 200 && repay.data.settled === true, `credit repayment failed: ${JSON.stringify(repay.data)}`);
  const shiftAfterRepay = (await req('/api/shifts/current', { token: cashier })).data;
  assert(Math.round(Number(shiftAfterRepay.creditCash)) === Math.round(Number(shiftBeforeCredit.creditCash)) + shortfall,
    'cash repayment must enter creditCash');
  const repayRow = (await req('/api/credits?all=1', { token: owner })).data.find(c => c.id === cRow.id);
  assert(Math.round(Number(repayRow.paid)) === shortfall && !!repayRow.settled_at, 'credit must settle after full repayment');
  assert((await req(`/api/orders/${partial.id}/void`, { method: 'POST', token: owner, body: { reason: 'smoke void' } })).status === 400,
    'a bill whose debt was repaid must not void');

  const undoPay = (await req(`/api/credits/${cRow.id}/payments`, { token: owner })).data[0];
  assert((await req(`/api/credit-payments/${undoPay.id}`, { method: 'DELETE', token: cashier, body: { reason: 'wrong bill' } })).status === 403,
    'cashier must not undo a credit repayment');
  assert((await req(`/api/credit-payments/${undoPay.id}`, { method: 'DELETE', token: owner, body: {} })).status === 400,
    'undo without a reason must fail');
  const undo = await req(`/api/credit-payments/${undoPay.id}`, { method: 'DELETE', token: owner, body: { reason: 'wrong bill' } });
  assert(undo.status === 200, `credit repayment undo failed: ${JSON.stringify(undo.data)}`);
  const undoneRow = (await req('/api/credits?all=1', { token: owner })).data.find(c => c.id === cRow.id);
  assert(Math.round(Number(undoneRow.paid)) === 0 && !undoneRow.settled_at, 'undo must reopen the debt');
  const shiftAfterUndo = (await req('/api/shifts/current', { token: cashier })).data;
  assert(Math.round(Number(shiftAfterUndo.creditCash)) === Math.round(Number(shiftBeforeCredit.creditCash)),
    'undo must take the repayment back out of shift cash');

  assert((await req(`/api/orders/${partial.id}/void`, { method: 'POST', token: owner, body: { reason: 'smoke void' } })).status === 200,
    'a bill whose debt is unpaid again must void');
  assert(!(await req('/api/credits?all=1', { token: owner })).data.some(c => c.order_id === partial.id),
    'voiding a bill with an unpaid debt must delete the credits row');
  assert((await req(`/api/orders/${fullCred.id}/void`, { method: 'POST', token: owner, body: { reason: 'smoke void' } })).status === 200,
    'a bill with a plain unpaid debt must void');
  assert(!(await req('/api/credits?all=1', { token: owner })).data.some(c => c.order_id === fullCred.id),
    'voiding must remove the 100% credit row too');
  sseCtrl.abort();

  const waiter = await login('2222');
  assert((await req('/api/reports/summary', { token: waiter })).status === 403, 'waiter must not read reports');
  assert((await req('/api/settings', { token: waiter })).status === 403, 'waiter must not read settings');
  assert((await req('/api/expenses', { token: waiter })).status === 403, 'waiter must not read expenses');
  assert((await req('/api/expense-categories', { token: waiter })).status === 403, 'waiter must not read expense categories');
  assert((await req('/api/backup', { token: waiter })).status === 403, 'waiter must not download backup');
  assert((await req('/api/audit-logs', { token: waiter })).status === 403, 'waiter must not read the audit log');
  assert((await req(`/api/customers/${pointCust.id}`, { method: 'PATCH', token: waiter, body: { points: 99999 } })).status === 403, 'waiter must not edit customer points');
  assert((await req('/api/kitchen', { token: waiter })).status === 200, 'waiter should read kitchen');
  assert((await req('/api/orders', { method: 'POST', token: waiter, body: { type: 'takeaway' } })).status === 200, 'waiter should create orders');

  // ---- extracted-page endpoints: stock movement ledger, expiring watch, category list ----
  assert((await req('/api/stock-moves', { token: waiter })).status === 403, 'waiter must not read the stock movement ledger');
  const ledgerOwner = await req('/api/stock-moves?limit=200', { token: owner });
  assert(ledgerOwner.status === 200 && Array.isArray(ledgerOwner.data.rows) && ledgerOwner.data.total >= ledgerOwner.data.rows.length, 'stock movement ledger failed');
  assert(ledgerOwner.data.rows.length > 0 && ledgerOwner.data.rows.every(r => r.item_name && r.item_name !== '—'), 'movement rows must carry an item name');
  assert(Array.isArray(ledgerOwner.data.types) && ledgerOwner.data.types.some(t => t.type === 'sale'), 'movement type facet missing');
  const ledgerSale = await req('/api/stock-moves?type=sale&limit=5', { token: cashier });
  assert(ledgerSale.status === 200 && ledgerSale.data.rows.length > 0 && ledgerSale.data.rows.every(r => r.type === 'sale'), 'stock movement type filter must hold');
  const ledgerAll = await req('/api/stock-moves?from=2000-01-01&to=2100-01-01&limit=1', { token: owner });
  const ledgerDb = new DatabaseSync(dbPath, { readOnly: true });
  const moveCount = ledgerDb.prepare('SELECT COUNT(*) AS n FROM stock_moves WHERE deleted_at IS NULL').get().n;
  ledgerDb.close();
  assert(ledgerAll.data.total === Number(moveCount), `stock movement total wrong: ${ledgerAll.data.total} vs ${moveCount}`);
  const ledgerPage2 = await req('/api/stock-moves?from=2000-01-01&to=2100-01-01&limit=1&offset=1', { token: owner });
  assert(ledgerPage2.data.rows[0]?.id !== ledgerAll.data.rows[0]?.id, 'stock movement offset paging must advance');
  assert((await req('/api/stock-moves?type=teleport', { token: owner })).status === 400, 'unknown movement type filter must be rejected');

  const expEndpoint = await req('/api/analytics/expiring?days=30', { token: owner });
  assert(expEndpoint.status === 200 && Array.isArray(expEndpoint.data.rows), 'expiring items endpoint failed');
  assert((await req('/api/analytics/expiring', { token: waiter })).status === 403, 'waiter must not read expiring items');

  const catsList = await req('/api/categories', { token: owner });
  assert(catsList.status === 200 && Array.isArray(catsList.data) && catsList.data.length > 0, 'category list failed');
  assert(typeof catsList.data[0].dish_count === 'number', 'category list must include dish_count');
  assert((await req('/api/categories', { token: cashier })).status === 200, 'cashier should read categories');
  assert((await req('/api/categories', { token: waiter })).status === 403, 'waiter must not list categories');

  // the cash drawer formula the Shifts page prints must match the server ledger
  const shiftForFormula = (await req('/api/shifts/current', { token: cashier })).data;
  assert(shiftForFormula && shiftForFormula.expectedCash ===
    shiftForFormula.shift.opening_cash + shiftForFormula.cash + shiftForFormula.creditCash - shiftForFormula.expenseCash,
    'expected cash must equal opening + cash + creditCash - expenseCash');

  assert((await req('/api/staff', { token: cashier })).status === 403, 'cashier must not list staff');
  assert((await req('/api/backup', { token: cashier })).status === 403, 'cashier must not download backup');
  const shiftOpen = await req('/api/shifts/current', { token: cashier });
  assert(shiftOpen.status === 200 && shiftOpen.data?.shift, 'shift should be open');

  // ---- discount ceiling: above the store limit a cashier needs an owner PIN ----
  const payable = (sub, disc) => {
    const taxable = sub - disc;
    return taxable + Math.round(taxable * taxRate / 100) + Math.round(taxable * serviceRate / 100);
  };
  const mkDiscOrder = async (qty) => {
    const id = (await req('/api/orders', { method: 'POST', token: owner, body: { type: 'takeaway' } })).data.id;
    await req(`/api/orders/${id}/items`, { method: 'POST', token: owner, body: { itemId: item.id, qty } });
    return id;
  };
  const d1 = await mkDiscOrder(2);
  const sub1 = (await req(`/api/orders/${d1}`, { token: owner })).data.total;
  const bigDisc = Math.round(sub1 / 2);
  const noPin = await req(`/api/orders/${d1}/pay`, {
    method: 'POST', token: cashier,
    body: { discount: bigDisc, payments: [{ method: 'cash', amount: payable(sub1, bigDisc) }] }
  });
  assert(noPin.status === 403, `discount over the ceiling must need an owner PIN (got ${noPin.status})`);
  const badPin = await req(`/api/orders/${d1}/pay`, {
    method: 'POST', token: cashier,
    body: { discount: bigDisc, ownerPin: '9999', payments: [{ method: 'cash', amount: payable(sub1, bigDisc) }] }
  });
  assert(badPin.status === 403, 'a wrong owner PIN must not approve a discount');
  const withPin = await req(`/api/orders/${d1}/pay`, {
    method: 'POST', token: cashier,
    body: { discount: bigDisc, ownerPin: '1234', payments: [{ method: 'cash', amount: payable(sub1, bigDisc) }] }
  });
  assert(withPin.status === 200 && withPin.data.discount === bigDisc, `owner PIN must approve the discount: ${JSON.stringify(withPin.data)}`);
  const d2 = await mkDiscOrder(1);
  const sub2 = (await req(`/api/orders/${d2}`, { token: owner })).data.total;
  const ownerDisc = Math.round(sub2 / 2);
  const byOwner = await req(`/api/orders/${d2}/pay`, {
    method: 'POST', token: owner,
    body: { discount: ownerDisc, payments: [{ method: 'cash', amount: payable(sub2, ownerDisc) }] }
  });
  assert(byOwner.status === 200, 'owner may discount without a PIN');
  const discAudit = (await req('/api/audit-logs?from=2000-01-01&to=2100-01-01&action=discount_override', { token: owner })).data;
  assert(discAudit.rows.some(r => r.amount === bigDisc), 'an approved over-limit discount must be audited');
  const withinLimit = await mkDiscOrder(1);
  const sub3 = (await req(`/api/orders/${withinLimit}`, { token: owner })).data.total;
  const small = Math.round(sub3 * 0.05);
  const smallPay = await req(`/api/orders/${withinLimit}/pay`, {
    method: 'POST', token: cashier,
    body: { discount: small, payments: [{ method: 'cash', amount: payable(sub3, small) }] }
  });
  assert(smallPay.status === 200, 'a discount inside the ceiling must pass without a PIN');

  // ---- paid bills: amend/void need owner, a grant, or an owner PIN; the ceiling still applies ----
  const d1Before = await req(`/api/orders/${d1}`, { token: owner });
  const d1Line = d1Before.data.items.find(i => i.status !== 'cancelled');
  const d1ClosedAt = d1Before.data.closed_at;
  assert((await req(`/api/orders/${d1}/amend`, { method: 'POST', token: cashier, body: { reason: 'x' } })).status === 403,
    'a cashier without sales.edit must not amend a paid bill');
  assert((await req(`/api/orders/${d1}/amend`, { method: 'POST', token: cashier, body: { reason: 'x', ownerPin: '9999' } })).status === 403,
    'a wrong owner PIN must not amend a paid bill');
  assert((await req(`/api/orders/${d1}/amend`, { method: 'POST', token: owner, body: {} })).status === 400,
    'an amend needs a reason');
  assert((await req(`/api/orders/${d1}/amend`, { method: 'POST', token: owner, body: { reason: 'x', items: [{ id: d1Line.id + 99999, qty: 1 }] } })).status === 400,
    'an amend must refuse lines outside the bill');
  assert((await req(`/api/orders/${d1}/amend`, { method: 'POST', token: owner, body: { reason: 'x', items: [{ id: d1Line.id, qty: 0 }] } })).status === 400,
    'an amend must not empty a line');
  assert((await req(`/api/orders/${d1}/amend`, { method: 'POST', token: waiter, body: { reason: 'x' } })).status === 403,
    'a waiter must not amend a paid bill');

  // happy path: the owner trims a kitchen-sent qty-3 line — stock follows the delta, not a restore/re-deduct pair
  const mainBefore = await req(`/api/orders/${orderId}`, { token: owner });
  const mainLine = mainBefore.data.items.find(i => i.status !== 'cancelled');
  const mainClosedAt = mainBefore.data.closed_at;
  const mainNo = mainBefore.data.order_no;
  const mainNewSub = beforePay.data.total - item.price;
  const mainNewTotal = payable(mainNewSub, 0);
  const roLedger1 = new DatabaseSync(dbPath, { readOnly: true });
  const ingCount = roLedger1.prepare('SELECT COUNT(*) AS n FROM recipe_items WHERE menu_item_id = ?').get(item.id).n;
  const cancelMovesBefore = roLedger1.prepare("SELECT COUNT(*) AS n FROM stock_moves WHERE ref_type = 'order' AND ref_id = ? AND type = 'sale_cancel'").get(orderId).n;
  roLedger1.close();
  const amendOwner = await req(`/api/orders/${orderId}/amend`, {
    method: 'POST', token: owner,
    body: { reason: 'one dish was never served', items: [{ id: mainLine.id, qty: 2 }],
            payments: [{ method: 'cash', amount: mainNewTotal }] }
  });
  assert(amendOwner.status === 200 && amendOwner.data.total === mainNewTotal, `owner amend failed: ${JSON.stringify(amendOwner.data)}`);
  assert(amendOwner.data.change_amount === 0 && amendOwner.data.closed_at === mainClosedAt,
    'an amend must settle exactly and keep the day bucket');
  const mainAfter = await req(`/api/orders/${orderId}`, { token: owner });
  assert(mainAfter.data.payments.length === 1 && mainAfter.data.payments[0].method === 'cash', 'an amend must rewrite payments');
  const roLedger2 = new DatabaseSync(dbPath, { readOnly: true });
  const cancelMovesAfter = roLedger2.prepare("SELECT COUNT(*) AS n FROM stock_moves WHERE ref_type = 'order' AND ref_id = ? AND type = 'sale_cancel'").get(orderId).n;
  roLedger2.close();
  assert(cancelMovesAfter - cancelMovesBefore === ingCount,
    `a qty amend must post exactly the recipe's counter moves (${cancelMovesBefore} -> ${cancelMovesAfter}, recipe ${ingCount})`);
  const billAmendAudit = (await req('/api/audit-logs?from=2000-01-01&to=2100-01-01&action=bill_amend', { token: owner })).data;
  assert(billAmendAudit.rows.some(r => r.order_no === mainNo), 'a bill amend must be audited');

  const d1NewDisc = Math.round(sub1 * 0.05);
  const d1NewTotal = payable(sub1, d1NewDisc);
  assert((await req(`/api/orders/${d1}/amend`, { method: 'POST', token: cashier, body: { reason: 'no pin', discount: d1NewDisc } })).status === 403,
    'without the grant a cashier amends only with an owner PIN');
  const amendPin = await req(`/api/orders/${d1}/amend`, {
    method: 'POST', token: cashier,
    body: { reason: 'PIN-confirmed correction', discount: d1NewDisc, payments: [{ method: 'cash', amount: d1NewTotal }], ownerPin: '1234' }
  });
  assert(amendPin.status === 200 && amendPin.data.total === d1NewTotal, `an owner PIN must unlock an amend: ${JSON.stringify(amendPin.data)}`);

  const d2No = (await req(`/api/orders/${d2}`, { token: owner })).data.order_no;
  assert((await req(`/api/orders/${d2}/void`, { method: 'POST', token: cashier, body: { reason: 'x' } })).status === 403,
    'a cashier without sales.delete must not void a paid bill');
  const d2VoidPin = await req(`/api/orders/${d2}/void`, { method: 'POST', token: cashier, body: { reason: 'guest left', ownerPin: '1234' } });
  assert(d2VoidPin.status === 200, 'an owner PIN must let a cashier void a paid bill');
  const paidVoidAudit = (await req('/api/audit-logs?from=2000-01-01&to=2100-01-01&action=paid_void', { token: owner })).data;
  assert(paidVoidAudit.rows.some(r => r.order_no === d2No && r.reason.includes('အတည်ပြု')),
    'the paid-void audit must name the approving owner');
  const openVoid = await mkDiscOrder(1);
  assert((await req(`/api/orders/${openVoid}/void`, { method: 'POST', token: cashier, body: { reason: 'open bill void still works' } })).status === 200,
    'a cashier voiding an open bill must keep working');

  const permsBefore = (await req('/api/role-permissions', { token: owner })).data.permissions;
  const grantedPerms = JSON.parse(JSON.stringify(permsBefore));
  grantedPerms.cashier.sales = { view: true, add: false, edit: true, delete: true };
  assert((await req('/api/role-permissions', { method: 'PUT', token: owner, body: { permissions: grantedPerms } })).status === 200,
    'granting sales.edit/delete failed');
  const amendGrant = await req(`/api/orders/${d1}/amend`, {
    method: 'POST', token: cashier, body: { reason: 'granted fix', payments: [{ method: 'kbzpay', amount: d1NewTotal }] }
  });
  assert(amendGrant.status === 200 && amendGrant.data.total === d1NewTotal, `a granted cashier must amend without a PIN: ${JSON.stringify(amendGrant.data)}`);
  assert((await req(`/api/orders/${d1}/amend`, { method: 'POST', token: cashier, body: { reason: 'over ceiling', discount: Math.round(sub1 / 2) } })).status === 403,
    'the discount ceiling must still demand an owner PIN on amend');
  const d3 = await mkDiscOrder(1);
  const subD3 = (await req(`/api/orders/${d3}`, { token: owner })).data.total;
  await req(`/api/orders/${d3}/pay`, { method: 'POST', token: cashier, body: { payments: [{ method: 'cash', amount: payable(subD3, 0) }] } });
  assert((await req(`/api/orders/${d3}/void`, { method: 'POST', token: cashier, body: { reason: 'granted void' } })).status === 200,
    'a granted cashier must void a paid bill without a PIN');
  assert((await req('/api/role-permissions/reset', { method: 'POST', token: owner })).status === 200, 'role permission reset failed');
  assert(((await req('/api/role-permissions', { token: owner })).data.permissions).cashier.sales.edit === false,
    'a reset must restore the default sales matrix');

  // ---- partial-quantity split: a merged qty-3 row can still go 1+2 ----
  const splitOrder = await req('/api/orders', { method: 'POST', token: owner, body: { type: 'dine_in', tableId: freeA.id, guests: 2 } });
  const splitAdd = await req(`/api/orders/${splitOrder.data.id}/items`, { method: 'POST', token: owner, body: { itemId: item.id, qty: 3 } });
  assert(splitAdd.status === 200 && splitAdd.data.qty === 3, 'qty-3 add must be one merged row');
  const splitBad = await req(`/api/orders/${splitOrder.data.id}/split`, {
    method: 'POST', token: owner, body: { items: [{ id: splitAdd.data.id, qty: 0 }] }
  });
  assert(splitBad.status === 400, 'a split qty below 1 must be rejected');
  const splitAll = await req(`/api/orders/${splitOrder.data.id}/split`, {
    method: 'POST', token: owner, body: { items: [{ id: splitAdd.data.id, qty: 3 }] }
  });
  assert(splitAll.status === 400, 'splitting the whole quantity must be refused like moving every row');
  const splitPartial = await req(`/api/orders/${splitOrder.data.id}/split`, {
    method: 'POST', token: owner, body: { items: [{ id: splitAdd.data.id, qty: 2 }] }
  });
  assert(splitPartial.status === 200, `partial split failed: ${JSON.stringify(splitPartial.data)}`);
  const splitDetail = await req(`/api/orders/${splitOrder.data.id}`, { token: owner });
  const splitKept = splitDetail.data.items.find(i => i.status !== 'cancelled');
  const splitNew = (await req(`/api/orders/${splitPartial.data.id}`, { token: owner })).data.items.find(i => i.status !== 'cancelled');
  assert(splitKept && splitKept.qty === 1 && splitNew && splitNew.qty === 2, 'a partial split must carve the quantity, not clone the row');
  assert((await req(`/api/orders/${splitPartial.data.id}/void`, { method: 'POST', token: owner, body: { reason: 'cleanup' } })).status === 200
      && (await req(`/api/orders/${splitOrder.data.id}/void`, { method: 'POST', token: owner, body: { reason: 'cleanup' } })).status === 200,
    'cleanup split bills');

  const shiftBefore = await req('/api/shifts/current', { token: cashier });
  const exp = await req('/api/expenses', {
    method: 'POST', token: cashier,
    body: { category: 'ပစ္စည်းဝယ်ခြင်း', amount: 500, vendor: 'test supplier', method: 'cash', spent_on: date }
  });
  assert(exp.status === 200, `cashier should add expense: ${JSON.stringify(exp.data)}`);
  const expList = await req(`/api/expenses?from=${date}&to=${date}`, { token: cashier });
  assert(expList.status === 200 && expList.data.total === 500 && expList.data.cash === 500, 'expense list totals wrong');
  assert(expList.data.rows.length === 1 && expList.data.rows[0].staff_name, 'expense row staff missing');
  const expId = expList.data.rows[0].id;
  assert((await req(`/api/expenses/${expId}`, { method: 'DELETE', token: cashier })).status === 403, 'cashier must not delete expenses');
  const shiftNow = await req('/api/shifts/current', { token: cashier });
  assert(shiftNow.data.expectedCash === shiftBefore.data.expectedCash - 500, `cash expense must lower expected cash: ${shiftBefore.data.expectedCash} -> ${shiftNow.data.expectedCash}`);

  const withExpense = await req(`/api/reports/summary?date=${date}`, { token: owner });
  assert(withExpense.data.expenses === 500, 'summary expense total wrong');
  assert(withExpense.data.netProfit === withExpense.data.profit - 500, 'summary net profit wrong');
  assert(withExpense.data.expenseByCategory[0]?.amount === 500, 'summary expense by category wrong');
  assert((await req(`/api/expenses/${expId}`, { method: 'DELETE', token: owner })).status === 200, 'owner should delete expense');
  const afterDelete = await req(`/api/expenses?from=${date}&to=${date}`, { token: cashier });
  assert(afterDelete.data.total === 0 && afterDelete.data.rows.length === 0, 'expense delete failed');

  const cats0 = await req('/api/expense-categories', { token: cashier });
  assert(cats0.status === 200 && cats0.data.some(c => c.name === 'လစာ'), 'seed expense categories missing');
  assert((await req('/api/expense-categories', { method: 'POST', token: cashier, body: { name: 'cashier cat' } })).status === 403, 'cashier must not add categories');
  const newCat = await req('/api/expense-categories', { method: 'POST', token: owner, body: { name: 'စမ်းသပ်' } });
  assert(newCat.status === 200 && newCat.data.id, 'owner add category failed');
  assert((await req('/api/expense-categories', { method: 'POST', token: owner, body: { name: 'စမ်းသပ်' } })).status === 409, 'duplicate category must fail');
  const catId = newCat.data.id;
  const catExp = await req('/api/expenses', {
    method: 'POST', token: owner, body: { category: 'စမ်းသပ်', amount: 200, method: 'cash', spent_on: date }
  });
  assert(catExp.status === 200, 'expense with managed category failed');
  const catRow = (await req(`/api/expenses?from=${date}&to=${date}`, { token: owner })).data.rows.find(r => r.category === 'စမ်းသပ်');
  assert(catRow, 'managed category expense missing');
  assert((await req(`/api/expense-categories/${catId}`, { method: 'PATCH', token: owner, body: { name: 'စမ်းသပ်၂' } })).status === 200, 'category rename failed');
  const renamedRows = (await req(`/api/expenses?from=${date}&to=${date}`, { token: owner })).data.rows;
  assert(renamedRows.some(r => r.category === 'စမ်းသပ်၂'), 'rename must update expense rows');
  assert((await req(`/api/expense-categories/${catId}`, { method: 'DELETE', token: owner })).status === 409, 'used category must not delete');
  assert((await req(`/api/expenses/${catRow.id}`, { method: 'DELETE', token: owner })).status === 200, 'delete category expense failed');
  assert((await req(`/api/expense-categories/${catId}`, { method: 'DELETE', token: owner })).status === 200, 'unused category delete failed');
  const autoCat = await req('/api/expenses', {
    method: 'POST', token: owner, body: { category: 'အလိုအလျောက်', amount: 100, spent_on: date }
  });
  assert(autoCat.status === 200, 'auto category expense failed');
  const cats1 = await req('/api/expense-categories', { token: owner });
  const autoRow = cats1.data.find(c => c.name === 'အလိုအလျောက်');
  assert(autoRow, 'expense must auto-register its category');
  const autoExp = (await req(`/api/expenses?from=${date}&to=${date}`, { token: owner })).data.rows.find(r => r.category === 'အလိုအလျောက်');
  await req(`/api/expenses/${autoExp.id}`, { method: 'DELETE', token: owner });
  assert((await req(`/api/expense-categories/${autoRow.id}`, { method: 'DELETE', token: owner })).status === 200, 'auto category cleanup failed');

  // inventory ledger: one write path, signed deltas, soft delete keeps history
  const near = (a, b) => Math.abs(Number(a) - Number(b)) < 1e-6;
  const invList = await req('/api/inventory', { token: owner });
  assert(invList.status === 200 && Array.isArray(invList.data.moveTypes), 'inventory list failed');
  const invItem = invList.data.items.find(i => i.name.startsWith('ဆန်'));
  assert(invItem, 'seed inventory item missing');
  const q0 = invItem.qty;

  const inMove = await req(`/api/inventory/${invItem.id}/move`, { method: 'POST', token: owner, body: { type: 'in', qty: 5, note: 'smoke in' } });
  assert(inMove.status === 200 && near(inMove.data.balance, q0 + 5), `in move balance wrong: ${JSON.stringify(inMove.data)}`);
  const wasteMove = await req(`/api/inventory/${invItem.id}/move`, { method: 'POST', token: owner, body: { type: 'waste', qty: 2, note: 'smoke waste', reason: 'ဖိတ်ကျ/အလေအလွင့်' } });
  assert(wasteMove.status === 200 && near(wasteMove.data.balance, q0 + 3), 'waste must reduce stock, never add');
  const wasteRow = (await req('/api/inventory', { token: owner })).data.moves.find(m => m.type === 'waste' && m.item_id === invItem.id);
  assert(wasteRow && wasteRow.reason === 'ဖိတ်ကျ/အလေအလွင့်', 'waste reason must be kept on the ledger');
  assert((await req(`/api/inventory/${invItem.id}/move`, { method: 'POST', token: owner, body: { type: 'teleport', qty: 1 } })).status === 400, 'unknown move type must be rejected');
  const negMove = await req(`/api/inventory/${invItem.id}/move`, { method: 'POST', token: owner, body: { type: 'out', qty: q0 + 50 } });
  assert(negMove.status === 200 && negMove.data.negative === true && !!negMove.data.warning, 'negative stock must be allowed with a warning');

  assert((await req(`/api/inventory/${invItem.id}`, { method: 'PATCH', token: owner, body: { qty: q0 + 1 } })).status === 200, 'patch qty failed');
  const afterPatch = await req('/api/inventory', { token: owner });
  assert(near(afterPatch.data.items.find(i => i.id === invItem.id).qty, q0 + 1), 'patch qty not applied');
  assert(afterPatch.data.moves.some(m => m.item_id === invItem.id && m.type === 'adjust' && m.balance_after !== null), 'qty edit must post an adjust move');

  const newInv = await req('/api/inventory', { method: 'POST', token: owner, body: { name: 'smoke item', unit: 'ကီလို', qty: 7, cost: 100, reorder_level: 1 } });
  assert(newInv.status === 200 && newInv.data.id, 'create item failed');
  const createdMoves = (await req('/api/inventory', { token: owner })).data.moves.filter(m => m.item_id === newInv.data.id);
  assert(createdMoves.length === 1 && createdMoves[0].type === 'in' && near(createdMoves[0].qty, 7), 'opening stock must be a ledger move');

  const bulk = await req('/api/inventory/bulk-move', { method: 'POST', token: owner, body: { ids: [newInv.data.id, invItem.id], type: 'out', qty: 1, note: 'smoke bulk' } });
  assert(bulk.status === 200 && bulk.data.count === 2, `bulk move failed: ${JSON.stringify(bulk.data)}`);
  const imp = await req('/api/inventory/bulk-import', { method: 'POST', token: owner, body: { items: [{ name: 'smoke item', qty: 9, unit: 'ကီလို', cost: 120 }] } });
  assert(imp.status === 200 && imp.data.updated === 1 && imp.data.adjusted === 1, `bulk import failed: ${JSON.stringify(imp.data)}`);
  const impRow = (await req('/api/inventory', { token: owner })).data.items.find(i => i.id === newInv.data.id);
  assert(near(impRow.qty, 9), 'bulk import must reconcile qty through an adjust move');
  const sheet = await req('/api/stock-counts/new', { token: owner });
  assert(sheet.status === 200 && sheet.data.items.length > 1, 'count sheet failed');
  const countedRice = sheet.data.items.find(i => i.item_id === invItem.id);
  const countedOther = sheet.data.items.find(i => i.item_id !== invItem.id);
  const postedCount = await req('/api/stock-counts', {
    method: 'POST', token: owner,
    body: { note: 'smoke count', items: [
      { item_id: countedRice.item_id, counted_qty: countedRice.system_qty + 2 },
      { item_id: countedOther.item_id, counted_qty: countedOther.system_qty - 1 }
    ] }
  });
  assert(postedCount.status === 200 && postedCount.data.diff_lines === 2, `stock count failed: ${JSON.stringify(postedCount.data)}`);
  const afterCount = await req('/api/inventory', { token: owner });
  assert(near(afterCount.data.items.find(i => i.id === countedOther.item_id).qty, countedOther.system_qty - 1), 'counted qty not applied');
  const countMoves = afterCount.data.moves.filter(m => m.ref_type === 'count');
  assert(countMoves.length === 2 && countMoves.every(m => m.type === 'adjust' && m.ref_type === 'count'), 'count must post adjust moves');
  const countList = await req('/api/stock-counts', { token: owner });
  assert(countList.status === 200 && countList.data[0].count_no === postedCount.data.count_no, 'count history missing');

  const suggestions = await req('/api/inventory/suggestions', { token: owner });
  assert(suggestions.status === 200 && Array.isArray(suggestions.data.rows) && suggestions.data.coverDays === 7, 'reorder suggestions failed');

  const ledgerStaff = await req('/api/stock-moves?from=2000-01-01&to=2100-01-01&limit=200', { token: owner });
  assert(ledgerStaff.status === 200 && ledgerStaff.data.rows.some(r => r.staff_name), 'movement rows must carry the staff who posted them');

  assert((await req('/api/inventory/bulk-delete', { method: 'POST', token: owner, body: { ids: [newInv.data.id] } })).status === 200, 'bulk delete failed');

  assert((await req(`/api/inventory/${invItem.id}`, { method: 'DELETE', token: owner })).status === 200, 'soft delete failed');
  const afterDeleteItem = await req('/api/inventory', { token: owner });
  assert(!afterDeleteItem.data.items.some(i => i.id === invItem.id), 'deleted item must leave the list');
  assert(afterDeleteItem.data.moves.some(m => m.item_id === invItem.id), 'deleted item must keep its ledger');

  // ---- purchasing: supplier -> PO -> GRN -> supplier ledger ----
  const sup = await req('/api/suppliers', { method: 'POST', token: owner, body: { name: 'smoke supplier', phone: '09-000' } });
  assert(sup.status === 200 && sup.data.id, 'create supplier failed');

  const linkItem = (await req('/api/inventory', { token: owner })).data.items.slice(-1)[0];
  assert((await req(`/api/inventory/${linkItem.id}`, { method: 'PATCH', token: owner, body: { supplier_id: sup.data.id } })).status === 200, 'link item to supplier failed');
  const linked = (await req('/api/inventory', { token: owner })).data.items.find(i => i.id === linkItem.id);
  assert(linked.supplier_id === sup.data.id && linked.supplier_name === 'smoke supplier', 'item must expose its supplier');
  assert((await req(`/api/inventory/${linkItem.id}`, { method: 'PATCH', token: owner, body: { supplier_id: 999999 } })).status === 400, 'unknown supplier must be rejected');

  const purchItems = (await req('/api/inventory', { token: owner })).data.items.filter(i => i.id !== linkItem.id).slice(0, 2);
  assert(purchItems.length === 2, 'need two items for the purchasing test');
  const beforePo = purchItems.map(i => i.qty);

  const po = await req('/api/purchase-orders', { method: 'POST', token: owner, body: {
    supplier_id: sup.data.id,
    items: [
      { item_id: purchItems[0].id, qty: 10, unit_cost: 1000 },
      { item_id: purchItems[1].id, qty: 4, unit_cost: 500 }
    ]
  } });
  assert(po.status === 200 && po.data.status === 'draft' && po.data.total === 12000, `PO create failed: ${JSON.stringify(po.data).slice(0, 300)}`);
  assert((await req(`/api/purchase-orders/${po.data.id}/approve`, { method: 'POST', token: cashier })).status === 403, 'cashier must not approve a PO');
  assert((await req(`/api/purchase-orders/${po.data.id}/approve`, { method: 'POST', token: owner })).data.status === 'approved', 'approve PO failed');
  assert((await req(`/api/purchase-orders/${po.data.id}/order`, { method: 'POST', token: owner })).data.status === 'ordered', 'order PO failed');

  const poItems = (await req(`/api/purchase-orders/${po.data.id}`, { token: owner })).data.items;
  const firstGrn = await req('/api/goods-receipts', { method: 'POST', token: owner, body: {
    po_id: po.data.id, invoice_no: 'INV-1', invoice_total: 7000, paid_amount: 2000, client_ref: 'smoke-grn-1',
    items: [{ po_item_id: poItems[0].id, qty: 6 }]
  } });
  assert(firstGrn.status === 200 && near(firstGrn.data.items[0].qty, 6), `GRN failed: ${JSON.stringify(firstGrn.data).slice(0, 300)}`);
  const afterGrn1 = await req(`/api/purchase-orders/${po.data.id}`, { token: owner });
  assert(afterGrn1.data.status === 'partially_received', 'partial receipt must set partially_received');
  const stockAfter1 = (await req('/api/inventory', { token: owner })).data.items.find(i => i.id === purchItems[0].id);
  assert(near(stockAfter1.qty, beforePo[0] + 6), 'GRN must add stock');
  assert(stockAfter1.avg_cost > 0, 'GRN must set a moving average cost');
  const grnMoves = (await req('/api/inventory', { token: owner })).data.moves.filter(m => m.ref_type === 'grn' && m.item_id === purchItems[0].id);
  assert(grnMoves.length === 1 && grnMoves[0].type === 'purchase' && near(grnMoves[0].qty, 6), 'GRN must post a purchase move');

  const supplierAfter = await req(`/api/suppliers/${sup.data.id}`, { token: owner });
  assert(supplierAfter.data.balance === 5000, `supplier balance must be invoice minus paid, got ${supplierAfter.data.balance}`);

  const replay = await req('/api/goods-receipts', { method: 'POST', token: owner, body: {
    po_id: po.data.id, client_ref: 'smoke-grn-1', items: [{ po_item_id: poItems[0].id, qty: 6 }]
  } });
  assert(replay.data.duplicated === true && replay.data.id === firstGrn.data.id, 'GRN client_ref must be idempotent');
  assert(near((await req('/api/inventory', { token: owner })).data.items.find(i => i.id === purchItems[0].id).qty, beforePo[0] + 6), 'replayed GRN must not add stock');

  const secondGrn = await req('/api/goods-receipts', { method: 'POST', token: owner, body: {
    po_id: po.data.id,
    items: [{ po_item_id: poItems[0].id, qty: 4 }, { po_item_id: poItems[1].id, qty: 4 }]
  } });
  assert(secondGrn.status === 200, `second GRN failed: ${JSON.stringify(secondGrn.data).slice(0, 300)}`);
  assert((await req(`/api/purchase-orders/${po.data.id}`, { token: owner })).data.status === 'received', 'full receipt must close the PO');

  const pay = await req(`/api/suppliers/${sup.data.id}/payments`, { method: 'POST', token: owner, body: { amount: 1500, note: 'smoke pay' } });
  assert(pay.status === 200 && pay.data.balance === 9500, `supplier payment failed: ${JSON.stringify(pay.data)}`);
  const supLedger = await req(`/api/supplier-ledger?supplier_id=${sup.data.id}`, { token: owner });
  assert(supLedger.status === 200 && supLedger.data.entries.length >= 3 && supLedger.data.balance === 9500, 'supplier ledger failed');

  const direct = await req('/api/goods-receipts', { method: 'POST', token: owner, body: {
    supplier_id: sup.data.id, invoice_total: 250,
    items: [{ item_id: purchItems[1].id, qty: 1, unit_cost: 250 }]
  } });
  assert(direct.status === 200, `direct GRN failed: ${JSON.stringify(direct.data).slice(0, 300)}`);
  assert(near((await req('/api/inventory', { token: owner })).data.items.find(i => i.id === purchItems[1].id).qty, beforePo[1] + 5), 'direct GRN must add stock');

  assert((await req(`/api/purchase-orders/${po.data.id}`, { method: 'PATCH', token: owner, body: { note: 'late edit' } })).status === 409, 'a received PO must reject edits');

  // ---- analytics ----
  const analytics = await req('/api/analytics/summary?days=30', { token: owner });
  assert(analytics.status === 200 && analytics.data.days === 30, `analytics failed: ${JSON.stringify(analytics.data).slice(0, 200)}`);
  const purchasedRow = analytics.data.usage.find(u => u.item_id === purchItems[0].id);
  assert(purchasedRow && near(purchasedRow.purchase_qty, 10), 'analytics must report received qty per item');
  assert(analytics.data.totals.purchases === 13250, `analytics purchases must total the GRN invoices, got ${analytics.data.totals.purchases}`);
  assert(analytics.data.totals.payable === 9750, `analytics payable must match the supplier ledger, got ${analytics.data.totals.payable}`);
  assert(Array.isArray(analytics.data.suppliers) && analytics.data.suppliers.some(s => s.purchased > 0), 'supplier performance missing');
  assert((await req('/api/analytics/summary', { token: waiter })).status === 403, 'waiter must not read analytics');
  const logout = await req('/api/auth/logout', { method: 'POST', token: owner });
  assert(logout.status === 200, 'logout failed');
  assert((await req('/api/bootstrap', { token: owner })).status === 401, 'logout must invalidate session');

  for (let i = 0; i < 10; i++) await req('/api/auth/login', { method: 'POST', body: { pin: '0000' } });
  assert((await req('/api/auth/login', { method: 'POST', body: { pin: '0000' } })).status === 429, 'login rate limit not enforced');

  console.log('SMOKE OK — auth, roles, order flow, split payment, discount ceiling, history, backup, reports, expenses, inventory ledger, stock count, suppliers/PO/GRN, analytics, audit log');
} catch (e) {
  console.error('SMOKE FAILED:', e.message);
  if (serverLog) console.error(serverLog);
  process.exitCode = 1;
} finally {
  server.kill();
  await sleep(400);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
