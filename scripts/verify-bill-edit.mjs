/* Bill-edit gate — the paid-bill authority UI on the နေ့စဉ် အရောင်းစာရင်း screen plus
   the cart-merge rule in the till. Proves: same item+price+note merges into one row;
   the owner sees ပြင်မည် + ဘီလ်ပယ်ဖျက် with no PIN row; an ungranted cashier gets the
   shield icons and an owner-PIN prompt (wrong PIN rejected, 1234 accepted); a granted
   cashier amends with no PIN row until the discount crosses the shop ceiling; and the
   amend/void controls live only in the receipt modal footer, never in the toolbar.

   Usage:
     node scripts/verify-bill-edit.mjs
     BE_APP=http://127.0.0.1:3000/ BE_API=http://127.0.0.1:3000 node scripts/verify-bill-edit.mjs
     BE_KEEP=1 node scripts/verify-bill-edit.mjs   (keep screenshots + temp dir)

   Without BE_APP it boots its own throwaway server (isolated POS_DATA_DIR,
   free port) that serves the built dist/ — run `npm run build` first.
*/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const SHOTS = 'data/verify-shots';
const KEEP = process.env.BE_KEEP === '1';
const log = [];
const note = (label, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' :: ' + detail : ''}`;
  log.push(line);
  console.log(line);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

const owned = process.env.BE_APP ? null : await (async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-bill-edit-'));
  const port = await freePort();
  const server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(port), POS_DATA_DIR: path.join(tmp, 'data'), POS_BACKUP_DIR: path.join(tmp, 'backups') },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  server.stdout.on('data', (d) => { serverLog += d; });
  server.stderr.on('data', (d) => { serverLog += d; });
  return { tmp, base: `http://127.0.0.1:${port}`, server, get log() { return serverLog; } };
})();
const APP = process.env.BE_APP || `${owned.base}/`;
const API = process.env.BE_API || owned.base;

fs.mkdirSync(path.join(root, SHOTS), { recursive: true });

/* ---------------- throwaway API + four paid bills ---------------- */
const auth = await (async () => {
  for (let i = 0; i < 90; i += 1) {
    try { if ((await fetch(`${API}/api/health`)).ok) break; } catch { /* not up yet */ }
    await sleep(200);
  }
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: process.env.BE_PIN || '1234' }),
  });
  const json = await res.json();
  if (!json.token) throw new Error(`owner login failed: ${JSON.stringify(json)}\n${owned?.log || ''}`);
  return json;
})();
const token = auth.token;
const api = async (p, method = 'GET', body) => {
  const r = await fetch(`${API}${p}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await r.json().catch(() => ({}));
  return { status: r.status, data };
};
const login = async (pin) => {
  const r = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.token) throw new Error(`login failed for PIN ${pin}: ${JSON.stringify(j)}`);
  return j;
};
const payable = (sub, disc = 0) => {
  const t = Number(settings0.tax_rate || 0);
  const s = Number(settings0.service_rate || 0);
  const taxable = sub - disc;
  return taxable + Math.round(taxable * t / 100) + Math.round(taxable * s / 100);
};

await api('/api/shifts/open', 'POST', { opening_cash: 100000 });
const settings0 = (await api('/api/settings')).data;
const catId = (await api('/api/categories')).data[0].id;
const dish = (await api('/api/items', 'POST', { category_id: catId, name: 'ဘီလ် စမ်း ဟင်း', price: 2000, cost: 900, station: 'kitchen' })).data;

/* POST /api/orders returns only the id — read the generated order_no back */
const createBill = async (type, tableId = null) => {
  const { id } = (await api('/api/orders', 'POST', tableId ? { type, tableId } : { type })).data;
  const o = (await api(`/api/orders/${id}`)).data;
  return { id, order_no: o.order_no };
};

/* bill A: three qty-1 adds of the same dish — the server must merge them into one row */
const billA = await createBill('takeaway');
for (let i = 0; i < 3; i += 1) await api(`/api/orders/${billA.id}/items`, 'POST', { itemId: dish.id, qty: 1 });
const merged = (await api(`/api/orders/${billA.id}`)).data;
note('API cart merge: 3× same dish = one row qty 3',
  merged.items.filter((it) => it.status !== 'cancelled').length === 1 && merged.items[0].qty === 3,
  `rows=${merged.items.filter((it) => it.status !== 'cancelled').length} qty=${merged.items[0]?.qty}`);
await api(`/api/orders/${billA.id}/pay`, 'POST', { discount: 0, payments: [{ method: 'cash', amount: payable(6000) }] });

const billB = await createBill('takeaway');
await api(`/api/orders/${billB.id}/items`, 'POST', { itemId: dish.id, qty: 2 });
await api(`/api/orders/${billB.id}/pay`, 'POST', { discount: 0, payments: [{ method: 'kbzpay', amount: payable(4000) }] });

const billC = await createBill('takeaway');
await api(`/api/orders/${billC.id}/items`, 'POST', { itemId: dish.id, qty: 2 });
await api(`/api/orders/${billC.id}/pay`, 'POST', { discount: 0, payments: [{ method: 'cash', amount: payable(4000) }] });

const billD = await createBill('takeaway');
await api(`/api/orders/${billD.id}/items`, 'POST', { itemId: dish.id, qty: 1 });
await api(`/api/orders/${billD.id}/pay`, 'POST', { discount: 0, payments: [{ method: 'cash', amount: payable(2000) }] });

/* an empty dine-in bill on the first table for the merge UI test */
const table = (await api('/api/tables')).data[0];
const billUI = await createBill('dine_in', table.id);

const ownerAuth = auth;
const cashierAuth = await login('1111');

/* ---------------- browser helpers ---------------- */
const browser = await chromium.launch();

async function newPage({ width, height, theme, lang, authJson }) {
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1,
    isMobile: width <= 720, hasTouch: width <= 720, locale: 'my-MM', acceptDownloads: true,
  });
  await ctx.addInitScript(({ auth, theme, lang }) => {
    localStorage.setItem('pos_auth', JSON.stringify(auth));
    localStorage.setItem('pos_lang', lang);
    localStorage.setItem('pos_theme', theme);
    localStorage.setItem('pos_nav_group', 'work');
  }, { auth: authJson, theme, lang });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('requestfailed', (r) => {
    if (r.url().includes('/api/events') || r.url().includes('/catalog/events')) return;
    errs.push('reqfail: ' + r.url().slice(0, 70));
  });
  page.on('response', (r) => {
    if (r.status() >= 400 && !r.url().includes('/events')) errs.push(`http ${r.status()}: ${r.url().slice(0, 70)}`);
  });
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2500 }).catch(() => {});
  await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(300);
  return { ctx, page, errs };
}

const signature = () => {
  const h = document.querySelector('main h2, main h3, main .toolbar-title');
  return `${(h?.textContent || '').trim().slice(0, 30)}|${(document.querySelector('main')?.innerText || '').length}`;
};

async function revealCap(page, key) {
  const sel = `.sidebar [data-nav="${key}"]`;
  if (await page.locator(sel).count()) return;
  const caps = page.locator('.sidebar .nav-cap-btn');
  for (let i = 0, n = await caps.count(); i < n; i += 1) {
    const cap = caps.nth(i);
    if (await cap.getAttribute('aria-expanded') !== 'true') {
      await cap.click();
      await page.waitForTimeout(110);
    }
    if (await page.locator(sel).count()) return;
  }
}

async function gotoKey(page, key, width) {
  const before = await page.evaluate(signature);
  if (width > 980) {
    await revealCap(page, key);
    await page.locator(`.sidebar .nav-btn[data-nav="${key}"]`).first().click();
  } else {
    const direct = page.locator(`.bottom-nav .bn-item[data-bn="${key}"]`);
    const more = page.locator('.bottom-nav .bn-item[data-bn="more"]');
    if (await direct.count() && await direct.first().isVisible()) {
      await direct.first().click();
    } else if (await more.count() && await more.isVisible()) {
      await more.click();
      await page.waitForSelector(`.ms-tile[data-ms="${key}"]`);
      await page.locator(`.ms-tile[data-ms="${key}"]`).click();
    } else {
      await page.locator(`.sidebar .nav-btn[data-nav="${key}"]`).first().click();
    }
  }
  await page.waitForFunction(signature, { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(450);
  const after = await page.evaluate(signature);
  if (after !== before) return after.split('|')[0];
  const active = await page.locator(
    `.sidebar .nav-btn[data-nav="${key}"].active, .bottom-nav .bn-item[data-bn="${key}"].active`
  ).count();
  return active ? after.split('|')[0] : 'NAV-FAIL';
}

/* ignore the 403s the probe itself triggers: wrong-PIN amend/void, and the
   /reports/daily summary a cashier without reports.view is expected to lose.
   Chrome also logs each one as a console error without a URL, so every expected
   `http 403` entry claims one matching console entry. */
const EXPECTED_403 = /http 403: .*(\/(amend|void)|\/reports\/daily)/;
const CONSOLE_403 = /console: .*(status of 403|Failed to load resource)/;
const errsClean = (errs, before) => {
  const slice = errs.slice(before);
  const expected = slice.filter((e) => EXPECTED_403.test(e)).length;
  let dropped = 0;
  return slice.filter((e) => {
    if (EXPECTED_403.test(e)) return false;
    if (CONSOLE_403.test(e) && dropped < expected) { dropped += 1; return false; }
    return true;
  });
};

const openReceipt = async (page, orderNo, tag) => {
  try {
    await page.locator('main .list-row', { hasText: `#${orderNo}` }).first().click({ timeout: 5000 });
  } catch (e) {
    await page.screenshot({ path: `${SHOTS}/be-debug-${tag || orderNo}.png` });
    throw e;
  }
  await page.waitForSelector('.modal .receipt-sheet', { timeout: 5000 });
  await page.waitForTimeout(200);
};
const receiptModal = (page) => page.locator('.modal.wide:has(.modal-head h3)');
const amendModal = (page) => page.locator('.modal:has(.modal-head h3:text-is("ဘီလ် ပြင်ဆင်"))');
const amendButtons = (page) => page.locator('.modal-foot button', { hasText: 'ပြင်မည်' });
/* language-independent: the void CTA is the modal footer's only danger button */
const voidButton = (page) => page.locator('.modal.wide .modal-foot button.danger');

/* ---------------- T1: cart merge in the till UI ---------------- */
{
  const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme: 'light', lang: 'my', authJson: ownerAuth });
  errs.length = 0;
  await gotoKey(page, 'tables', 1280);
  await page.locator('main .table-card').first().click();
  await page.waitForSelector('main .item-grid .item-card', { timeout: 6000 });
  const card = page.locator('main .item-grid .item-card', { hasText: 'ဘီလ် စမ်း ဟင်း' }).first();
  await card.click();
  await page.waitForTimeout(500);
  await card.click();
  await page.waitForTimeout(500);
  await card.click();
  await page.waitForTimeout(700);
  const cart = await page.evaluate(() => ({
    rows: [...document.querySelectorAll('.cart-item')].map((r) => ({
      name: (r.querySelector('.ci-name')?.textContent || '').trim(),
      qty: (r.querySelector('.qty-stepper .qty')?.textContent || '').trim(),
    })),
    orderId: location.hash,
  }));
  const mergeOk = cart.rows.length === 1 && cart.rows[0].qty === '3' && cart.rows[0].name.includes('ဘီလ် စမ်း ဟင်း');
  note('UI cart merge: tapping 3× keeps one row, qty 3', mergeOk && !errs.length,
    `rows=${JSON.stringify(cart.rows)} ${errs[0] || ''}`);
  if (!mergeOk || KEEP) await page.screenshot({ path: `${SHOTS}/be-cart-merge.png` });
  await ctx.close();
}

/* ---------------- T2: owner amends a paid bill, no PIN row ---------------- */
{
  const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme: 'light', lang: 'my', authJson: ownerAuth });
  errs.length = 0;
  const head = await gotoKey(page, 'sales', 1280);
  await openReceipt(page, billA.order_no, 'T2-open');

  const footer = await page.evaluate(() => {
    const foot = document.querySelector('.modal.wide .modal-foot');
    return [...(foot?.querySelectorAll('button') || [])].map((b) => ({
      text: (b.textContent || '').trim(),
      danger: b.classList.contains('danger'),
      path: b.querySelector('svg path')?.getAttribute('d') || '',
    }));
  });
  const ownerFooter = footer.some((b) => b.text.includes('ပြင်မည်'))
    && footer.some((b) => b.danger && b.path.startsWith('M4 7h16'));
  note('BE owner receipt footer: ပြင်မည် + ဘီလ်ပယ်ဖျက် (trash icon)', ownerFooter, JSON.stringify(footer));

  await amendButtons(page).first().click();
  await page.waitForSelector('.modal:has(.modal-head h3:text-is("ဘီလ် ပြင်ဆင်"))', { timeout: 5000 });
  await page.waitForTimeout(200);
  const pinCount = await amendModal(page).locator('input[type="password"]').count();
  const minus = amendModal(page).locator('.qty-stepper .qty-btn').first();
  await minus.click();
  await page.waitForTimeout(200);
  const qtyNow = await amendModal(page).locator('.qty-stepper .qty').first().innerText();
  const reason = amendModal(page).locator('.field input:not([type="password"])').first();
  await reason.fill('စမ်းသပ် ပြင်ဆင်ခြင်း');
  await page.waitForTimeout(150);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/amend') && r.request().method() === 'POST'),
    amendModal(page).locator('.modal-foot button', { hasText: 'ပြင်မည်' }).click(),
  ]);
  await page.waitForTimeout(900);
  const saved = (await api(`/api/orders/${billA.id}`)).data;
  const toast = await page.locator('.toast').first().innerText().catch(() => '');
  const amendOk = pinCount === 0 && qtyNow.trim() === '2'
    && saved.items[0].qty === 2 && saved.status === 'paid'
    && saved.total === payable(4000) && toast.includes('ပြင်ဆင်ပြီး');
  note('BE owner amend: qty 3→2 saved, total recomputed, no PIN asked',
    amendOk && errsClean(errs, 0).length === 0,
    `pin=${pinCount} qty=${qtyNow} savedQty=${saved.items[0]?.qty} total=${saved.total} want=${payable(4000)} toast="${toast.slice(0, 30)}" ${errsClean(errs, 0)[0] || ''}`);

  /* the receipt behind the modal refetched itself — reprint-ready */
  const receiptQty = await receiptModal(page).evaluate((m) => m.innerText);
  const fmt = (n) => n.toLocaleString('en-US');
  note('BE receipt refetched after amend (fresh bill behind the modal)',
    receiptQty.includes('ဘီလ် စမ်း ဟင်း') && receiptQty.includes(fmt(payable(4000))),
    `hasTotal=${receiptQty.includes(fmt(payable(4000)))}`);
  if (KEEP) await page.screenshot({ path: `${SHOTS}/be-owner-amend.png` });
  await ctx.close();
}

/* ---------------- T3: ungranted cashier — shield icons + PIN prompt (wrong then right) ---------------- */
{
  const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme: 'light', lang: 'my', authJson: cashierAuth });
  errs.length = 0;
  let errMark = 0;
  const head = await gotoKey(page, 'sales', 1280);
  await openReceipt(page, billB.order_no, 'T3-open');

  const footer = await page.evaluate(() => {
    const foot = document.querySelector('.modal.wide .modal-foot');
    return [...(foot?.querySelectorAll('button') || [])].map((b) => ({
      text: (b.textContent || '').trim(),
      danger: b.classList.contains('danger'),
      path: b.querySelector('svg path')?.getAttribute('d') || '',
    }));
  });
  const cashierFooter = footer.some((b) => b.text.includes('ပြင်မည်'))
    && footer.some((b) => b.danger && b.path.startsWith('M12 3l7 3v6'));
  note('BE cashier ungranted: same buttons but shield icon on void', cashierFooter, JSON.stringify(footer));

  await amendButtons(page).first().click();
  await page.waitForSelector('.modal:has(.modal-head h3:text-is("ဘီလ် ပြင်ဆင်"))', { timeout: 5000 });
  await page.waitForTimeout(200);
  const pinRow = await amendModal(page).locator('input[type="password"]').count();
  /* the kbzpay row is already tendered at the old total — reducing the qty would leave
     the QR row over-tendered (the server rightly refuses). A discount to the exact
     ceiling keeps every seeded payment row valid. */
  await amendModal(page).locator('.pay-summary input[type="number"]').first().fill('400');
  await page.waitForTimeout(200);
  /* the kbzpay row was tendered at the old total; ကျန်ကို ဖြည့် brings it down to the
     new total — the server refuses over-tendered non-cash rows otherwise */
  await amendModal(page).locator('.pay-row .link-btn').first().click();
  await page.waitForTimeout(200);
  await amendModal(page).locator('.field input:not([type="password"])').first().fill('ပြင်ရ အကြောင်း');
  await amendModal(page).locator('input[type="password"]').first().fill('9999');
  await page.waitForTimeout(150);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/amend') && r.request().method() === 'POST'),
    amendModal(page).locator('.modal-foot button', { hasText: 'ပြင်မည်' }).click(),
  ]);
  await page.waitForTimeout(700);
  const errText = await amendModal(page).locator('.error-text').innerText().catch(() => '');
  const wrongPinOk = pinRow === 1 && errText.includes('ဆိုင်ရှင် PIN') && errText.includes('ပြင်ရန်');
  note('BE cashier wrong PIN rejected inside the amend modal', wrongPinOk,
    `pinRow=${pinRow} err="${errText.slice(0, 60)}"`);
  if (!wrongPinOk || KEEP) await page.screenshot({ path: `${SHOTS}/be-cashier-wrongpin.png` });

  errMark = errs.length;
  await amendModal(page).locator('input[type="password"]').first().fill('1234');
  await page.waitForTimeout(150);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/amend') && r.request().method() === 'POST'),
    amendModal(page).locator('.modal-foot button', { hasText: 'ပြင်မည်' }).click(),
  ]);
  await page.waitForTimeout(900);
  const saved = (await api(`/api/orders/${billB.id}`)).data;
  const auditRows = (await api(`/api/audit-logs?action=bill_amend&limit=5`)).data;
  const amendOk = saved.discount === 400 && saved.status === 'paid'
    && saved.total === payable(3600)
    && auditRows.rows?.some((r) => r.order_no === billB.order_no && (r.reason || '').includes('အတည်ပြု'));
  note('BE cashier PIN amend saved + audit names the approver', amendOk && errsClean(errs, errMark).length === 0,
    `disc=${saved.discount} total=${saved.total} want=${payable(3600)} ${errsClean(errs, errMark)[0] || ''}`);
  await ctx.close();
}

/* ---------------- T4: granted cashier — no PIN row until the ceiling is crossed ---------------- */
{
  const before = (await api('/api/role-permissions')).data;
  const grantedPerms = JSON.parse(JSON.stringify(before.permissions));
  grantedPerms.cashier.sales.edit = true;
  await api('/api/role-permissions', 'PUT', { permissions: grantedPerms });

  const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme: 'light', lang: 'my', authJson: cashierAuth });
  errs.length = 0;
  let errMark = 0;
  const head = await gotoKey(page, 'sales', 1280);
  await openReceipt(page, billC.order_no, 'T4-open');
  await amendButtons(page).first().click();
  await page.waitForSelector('.modal:has(.modal-head h3:text-is("ဘီလ် ပြင်ဆင်"))', { timeout: 5000 });
  await page.waitForTimeout(200);
  const pinBefore = await amendModal(page).locator('input[type="password"]').count();

  /* discount at the ceiling (10% of 4000) — still no PIN */
  const discInput = amendModal(page).locator('.pay-summary input[type="number"]').first();
  await discInput.fill('400');
  await page.waitForTimeout(200);
  const pinAtCap = await amendModal(page).locator('input[type="password"]').count();
  await amendModal(page).locator('.field input:not([type="password"])').first().fill('ခွင့်ပြုချက်နှင့် ပြင်');
  await page.waitForTimeout(150);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/amend') && r.request().method() === 'POST'),
    amendModal(page).locator('.modal-foot button', { hasText: 'ပြင်မည်' }).click(),
  ]);
  await page.waitForTimeout(900);
  const saved = (await api(`/api/orders/${billC.id}`)).data;
  const grantedOk = pinBefore === 0 && pinAtCap === 0 && saved.discount === 400
    && saved.total === payable(3600) && saved.status === 'paid';
  note('BE granted cashier amends at the ceiling without a PIN', grantedOk && errsClean(errs, 0).length === 0,
    `pin=${pinBefore}/${pinAtCap} disc=${saved.discount} total=${saved.total} want=${payable(3600)} ${errsClean(errs, 0)[0] || ''}`);

  /* over-ceiling discount must bring the PIN row back even for a grant — the receipt
     modal is already showing the refetched bill, so amend straight from it */
  await amendButtons(page).first().click();
  await page.waitForSelector('.modal:has(.modal-head h3:text-is("ဘီလ် ပြင်ဆင်"))', { timeout: 5000 });
  await page.waitForTimeout(200);
  await amendModal(page).locator('.pay-summary input[type="number"]').first().fill('500');
  await page.waitForTimeout(200);
  const pinOverCap = await amendModal(page).locator('input[type="password"]').count();
  note('BE over-ceiling discount re-asks the owner PIN despite the grant', pinOverCap === 1, `pin=${pinOverCap}`);
  if (!grantedOk || pinOverCap !== 1 || KEEP) await page.screenshot({ path: `${SHOTS}/be-granted-amend.png` });
  await ctx.close();

  await api('/api/role-permissions', 'PUT', { permissions: before.permissions });
  const after = (await api('/api/role-permissions')).data;
  note('BE grant reset (cashier.sales.edit back to false)', after.permissions.cashier?.sales?.edit === false,
    `edit=${after.permissions.cashier?.sales?.edit}`);
}

/* ---------------- T5: ungranted cashier voids with an owner PIN ---------------- */
{
  const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme: 'light', lang: 'my', authJson: cashierAuth });
  errs.length = 0;
  let errMark = 0;
  const head = await gotoKey(page, 'sales', 1280);
  await openReceipt(page, billD.order_no, 'T5-open');
  await voidButton(page).click();
  await page.waitForSelector('.modal:has(.modal-head h3:text-is("ငွေရှင်းပြီး ဘီလ်ပယ်ဖျက်မည်"))', { timeout: 5000 });
  await page.waitForTimeout(200);
  const dialog = page.locator('.modal:has(.modal-head h3:text-is("ငွေရှင်းပြီး ဘီလ်ပယ်ဖျက်မည်"))');
  const fields = await dialog.locator('input').count();
  const pinField = await dialog.locator('input[type="password"]').count();

  await dialog.locator('input:not([type="password"])').first().fill('မှားယွင်းသော ဘီလ်');
  await dialog.locator('input[type="password"]').first().fill('9999');
  await page.waitForTimeout(150);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/void') && r.request().method() === 'POST'),
    dialog.locator('.modal-foot .btn.danger').click(),
  ]);
  await page.waitForTimeout(700);
  const toast = await page.locator('.toast').last().innerText().catch(() => '');
  const stillOpen = await dialog.count();
  const wrongOk = fields === 2 && pinField === 1 && stillOpen === 1 && toast.includes('ဆိုင်ရှင်');
  note('BE void with wrong PIN: dialog stays open, server message toasted', wrongOk,
    `fields=${fields} pin=${pinField} toast="${toast.slice(0, 50)}"`);
  if (!wrongOk || KEEP) await page.screenshot({ path: `${SHOTS}/be-void-wrongpin.png` });

  errMark = errs.length;
  await dialog.locator('input[type="password"]').first().fill('1234');
  await page.waitForTimeout(150);
  await Promise.all([
    page.waitForResponse((r) => r.url().includes('/void') && r.request().method() === 'POST'),
    dialog.locator('.modal-foot .btn.danger').click(),
  ]);
  await page.waitForTimeout(1000);
  const saved = (await api(`/api/orders/${billD.id}`)).data;
  const rowGone = await page.locator('main .list-row', { hasText: `#${billD.order_no}` }).count();
  const voidOk = saved.status === 'void' && rowGone === 0;
  note('BE void with owner PIN: bill voided and gone from the paid list', voidOk && errsClean(errs, errMark).length === 0,
    `status=${saved.status} rows=${rowGone} ${errsClean(errs, errMark)[0] || ''}`);

  /* the controls never leak into the toolbar */
  const leak = await page.evaluate(() => {
    const main = document.querySelector('main');
    return [...(main?.querySelectorAll('button') || [])]
      .filter((b) => /ပြင်မည်|ဘီလ်ပယ်ဖျက်/.test(b.textContent || '') && !b.closest('.modal'))
      .length;
  });
  note('BE amend/void buttons never appear outside a modal', leak === 0, `leak=${leak}`);
  if (KEEP) await page.screenshot({ path: `${SHOTS}/be-void-done.png` });
  await ctx.close();
}

/* ---------------- T6: amend modal fits Myanmar-common phone widths ---------------- */
const MATRIX = [
  { name: '390x844', width: 390, height: 844 },
  { name: '320x568', width: 320, height: 568 },
];
for (const vp of MATRIX) {
  const { ctx, page, errs } = await newPage({ width: vp.width, height: vp.height, theme: 'light', lang: 'my', authJson: cashierAuth });
  errs.length = 0;
  await gotoKey(page, 'sales', vp.width);
  await openReceipt(page, billC.order_no, 'T4-open');
  await amendButtons(page).first().click();
  await page.waitForSelector('.modal:has(.modal-head h3:text-is("ဘီလ် ပြင်ဆင်"))', { timeout: 5000 });
  await page.waitForTimeout(250);
  const m = await page.evaluate(() => {
    const modal = [...document.querySelectorAll('.modal')].find(
      (el) => (el.querySelector('.modal-head h3')?.textContent || '') === 'ဘီလ် ပြင်ဆင်'
    );
    const btns = [...(modal?.querySelectorAll('.modal-foot button') || [])];
    return {
      over: document.documentElement.scrollWidth - window.innerWidth,
      modalW: modal ? Math.round(modal.getBoundingClientRect().width) : 0,
      minBtn: Math.min(...btns.map((b) => Math.round(b.getBoundingClientRect().height))),
      qtyRows: modal ? modal.querySelectorAll('.qty-stepper').length : 0,
      payRows: modal ? modal.querySelectorAll('.pay-row').length : 1,
    };
  });
  const ok = m.over <= 0 && m.minBtn >= 40 && m.qtyRows >= 1;
  note(`BE amend modal fits ${vp.name}`, ok && errsClean(errs, 0).length === 0,
    `over=${m.over} modalW=${m.modalW} minBtn=${m.minBtn} qtyRows=${m.qtyRows} ${errsClean(errs, 0)[0] || ''}`);
  if (!ok || KEEP) await page.screenshot({ path: `${SHOTS}/be-amend-${vp.name}.png` });
  await ctx.close();
}

await browser.close();
if (owned?.server && owned.server.exitCode === null) {
  await new Promise((r) => { owned.server.once('exit', r); owned.server.kill(); setTimeout(r, 4000); });
}
if (owned?.tmp) {
  if (KEEP) console.log('temp dir kept: ' + owned.tmp);
  else for (let i = 0; i < 6; i += 1) {
    try { await fsp.rm(owned.tmp, { recursive: true, force: true }); break; } catch { await sleep(400); }
  }
}
const bad = log.filter((l) => l.startsWith('FAIL')).length;
console.log(`\n=== BILL EDIT: ${bad}/${log.length} failing ===`);
process.exit(bad ? 1 : 0);
