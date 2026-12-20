/* UI verification for the auto-credit flow (PayModal) and the Credits repay pill.
   Runs against its own throwaway server + seeded temp POS_DATA_DIR, like smoke.mjs,
   and drives the built dist/ the same way the release gates do.

     node scripts/verify-credit-ui.mjs
*/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ui-credit-'));
const dataDir = path.join(tmp, 'data');
const backupDir = path.join(tmp, 'backups');
const port = 4300 + Math.floor(Math.random() * 120);
const base = `http://127.0.0.1:${port}`;
const SHOTS = 'data/verify-shots';

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), POS_DATA_DIR: dataDir, POS_BACKUP_DIR: backupDir },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const log = [];
const note = (t, ok, d = '') => { const line = `${ok ? 'PASS' : 'FAIL'} ${t}${d ? ' :: ' + d : ''}`; log.push(line); console.log(line); };
const assert = (cond, message) => { if (!cond) throw new Error(message); };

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

const login = async (pin) => {
  const r = await req('/api/auth/login', { method: 'POST', body: { pin } });
  assert(r.status === 200 && r.data.token, `login failed for PIN ${pin}`);
  return r.data;
};

try {
  await waitForServer();
  const owner = await login('1234');
  const cashier = await login('1111');
  await req('/api/shifts/open', { method: 'POST', token: cashier.token, body: { opening_cash: 10000 } });
  const boot = await req('/api/bootstrap', { token: owner.token });
  const cust = boot.data.customers[0];
  const taxRate = Number(boot.data.settings.tax_rate || 0);
  const serviceRate = Number(boot.data.settings.service_rate || 0);
  const item = boot.data.items.find(i => i.available);
  const mkOrder = async (tableId) => {
    const c = await req('/api/orders', { method: 'POST', token: owner.token, body: tableId ? { type: 'dine_in', tableId } : { type: 'takeaway' } });
    assert(c.status === 200 && c.data.id, 'order create failed');
    await req(`/api/orders/${c.data.id}/items`, { method: 'POST', token: owner.token, body: { itemId: item.id, qty: 2 } });
    const d = await req(`/api/orders/${c.data.id}`, { token: owner.token });
    const sub = d.data.total;
    return { id: c.data.id, total: sub + Math.round(sub * taxRate / 100) + Math.round(sub * serviceRate / 100) };
  };

  const t1 = await mkOrder(boot.data.tables.find(x => !x.order_id)?.id);
  const cashPart = Math.floor(t1.total * 0.55);
  const shortfall = t1.total - cashPart;

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  fs.mkdirSync(SHOTS, { recursive: true });

  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(s => localStorage.setItem('pos_auth', JSON.stringify(s)), owner);
  await page.evaluate(() => localStorage.setItem('pos_lang', 'my'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.bottom-nav', { state: 'attached' });
  await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2500 }).catch(() => {});
  await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 2000 }).catch(() => {});

  const dismissOverlays = async () => {
    await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2000 }).catch(() => {});
    while (await page.locator('.overlay [aria-label="close"]').count()) {
      await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(300);
    }
  };

  const openOrderAndPay = async () => {
    await page.locator('.table-card.busy').first().tap();
    await page.waitForSelector('.cart-fab');
    await page.locator('.cart-fab').tap();
    await page.waitForSelector('[data-action="pay"]');
    await page.locator('[data-action="pay"]').tap();
    await page.waitForSelector('.pay-rows');
  };

  // ---- PayModal: partial cash without a customer is blocked ----
  await openOrderAndPay();
  await page.locator('.pay-row input').first().fill(String(cashPart));

  const banner = page.locator('.pay-credit-note');
  await banner.waitFor();
  const blockedCls = await banner.getAttribute('class');
  note('banner blocked class', blockedCls.includes('is-blocked'), blockedCls);
  const blockedText = (await banner.innerText()).trim();
  note('banner blocked text', blockedText.includes('ဖောက်သည်'), blockedText);
  note('customer select highlighted', (await page.locator('.field-alert select').count()) === 1);

  await page.locator('.modal-foot .btn:not(.ghost)').tap();
  await page.waitForSelector('.error-text');
  const errText = (await page.locator('.error-text').innerText()).trim();
  note('submit blocked error', errText.includes('ဖောက်သည်'), errText);

  // ---- picking a customer arms the auto-credit ----
  await page.locator('.field-alert select').selectOption(String(cust.id));
  await page.waitForTimeout(250);
  const armedCls = await banner.getAttribute('class');
  note('banner unblocks', !armedCls.includes('is-blocked'), armedCls);
  const armedText = (await banner.innerText()).trim();
  note('banner armed text', armedText.includes('အလိုအလျောက်') && armedText.includes(shortfall.toLocaleString('en-US')), armedText);
  note('highlight cleared', (await page.locator('.field-alert').count()) === 0);
  note('error cleared', (await page.locator('.error-text').count()) === 0);
  const btnText = (await page.locator('.modal-foot .btn:not(.ghost)').innerText()).trim();
  note('submit label shows credit part', btnText.includes('အကြွေး') && btnText.includes(shortfall.toLocaleString('en-US')), btnText);

  await page.locator('.modal-foot .btn:not(.ghost)').tap();
  await page.waitForSelector('.pay-rows', { state: 'detached' });
  await dismissOverlays();
  note('partial+credit submitted', true);

  const d1 = await req(`/api/orders/${t1.id}`, { token: owner.token });
  note('order paid with cash+credit rows', d1.data.status === 'paid'
    && d1.data.payments.length === 2
    && d1.data.payments.some(p => p.method === 'credit' && Math.round(Number(p.amount)) === shortfall),
    JSON.stringify(d1.data.payments));
  const cr = (await req('/api/credits', { token: owner.token })).data.find(c => c.order_id === t1.id);
  note('credits row created', !!cr && Math.round(Number(cr.amount)) === shortfall && cr.customer_id === cust.id,
    cr ? `amount=${cr.amount} cust=${cr.customer_id}` : 'missing');

  // ---- Credits screen: repay pill ----
  const gotoCredits = async () => {
    await page.locator('.bottom-nav .bn-item[data-bn="more"][aria-haspopup="dialog"]').tap();
    await page.waitForSelector('.ms-tile[data-ms="credits"]');
    await page.locator('.ms-tile[data-ms="credits"]').tap();
    await page.waitForSelector('.credit-row');
  };
  await gotoCredits();
  errs.length = 0;
  const pill = page.locator('.credit-row .credit-act').first();
  note('pill label (my)', (await pill.innerText()).trim() === 'ငွေဆပ်မည်', (await pill.innerText()).trim());
  note('legacy chevron removed', (await page.locator('.credit-go').count()) === 0);
  const pillBox = await pill.boundingBox();
  note('pill tap height >= 36px', !!pillBox && pillBox.height >= 36, pillBox ? `${Math.round(pillBox.height)}px` : 'no box');

  const overflow = () => page.evaluate(() => {
    const vw = innerWidth;
    let worst = null;
    if (document.documentElement.scrollWidth - vw > 0) {
      for (const el of document.querySelectorAll('main *, .bottom-nav, header *, .modal, .modal *')) {
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        if (!worst || r.right > worst.right) worst = { right: Math.round(r.right), cls: (el.className || '').toString().slice(0, 44), tag: el.tagName.toLowerCase() };
      }
    }
    return { over: document.documentElement.scrollWidth - vw, worst, lang: document.documentElement.lang, theme: document.documentElement.dataset.theme };
  });

  // ---- sweep: 3 languages x 2 themes x 3 viewports, zero horizontal overflow ----
  const expectPill = { my: 'ငွေဆပ်မည်', en: 'Repay', zh: '还款' };
  for (const lang of ['my', 'en', 'zh']) {
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(([l, th]) => { localStorage.setItem('pos_lang', l); localStorage.setItem('pos_theme', th); }, [lang, theme]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.bottom-nav', { state: 'attached' });
      await page.waitForFunction(l => document.documentElement.lang === l, lang, { timeout: 6000 }).catch(() => {});
      await page.waitForFunction(th => document.documentElement.dataset.theme === th, theme, { timeout: 6000 }).catch(() => {});
      await dismissOverlays();
      await gotoCredits();
      errs.length = 0;
      for (const [w, h] of [[320, 568], [390, 844], [1280, 800]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(250);
        const s = await overflow();
        const pillText = (await page.locator('.credit-row .credit-act').first().innerText()).trim();
        const ok = s.over <= 0 && pillText === expectPill[lang] && errs.length === 0;
        note(`OV credits ${lang}/${theme} @${w}x${h}`, ok,
          `pill="${pillText}" over=${s.over}px${s.worst ? ` worst=${s.worst.tag}.${s.worst.cls} R${s.worst.right}` : ''}${errs.length ? ` JS:${errs[0].slice(0, 70)}` : ''}`);
        if (!ok && s.over > 0) await page.screenshot({ path: `${SHOTS}/credit-ui-${lang}-${theme}-${w}.png` });
      }
      // dark/light pill contrast: text color must differ from its own background
      const cols = await page.evaluate(() => {
        const el = document.querySelector('.credit-row .credit-act');
        const cs = getComputedStyle(el);
        return { color: cs.color, bg: cs.backgroundColor, border: cs.borderTopColor };
      });
      note(`pill contrast ${lang}/${theme}`, cols.color !== cols.bg && cols.color !== cols.border, JSON.stringify(cols));
    }
  }

  // ---- repayment through the Credits UI ----
  await page.setViewportSize({ width: 390, height: 844 });
  await page.evaluate(() => { localStorage.setItem('pos_lang', 'my'); localStorage.setItem('pos_theme', 'light'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.bottom-nav', { state: 'attached' });
  await dismissOverlays();
  await gotoCredits();
  errs.length = 0;
  await page.locator('.credit-row').first().tap();
  await page.waitForSelector('.pay-summary');
  const settleTitle = (await page.locator('.modal-head, .modal h3, .modal-title').first().innerText().catch(() => '')).trim();
  await page.locator('.modal-foot .btn:not(.ghost)').tap();
  await page.waitForSelector('.credit-row', { state: 'detached', timeout: 10000 });
  note('UI repayment clears the debt from the open list', true, settleTitle.slice(0, 40));
  const all = (await req('/api/credits?all=1', { token: owner.token })).data;
  const row1 = all.find(c => c.order_id === t1.id);
  note('repayment recorded + settled', !!row1 && Math.round(Number(row1.paid)) === shortfall && !!row1.settled_at,
    row1 ? `paid=${row1.paid} settled=${row1.settled_at}` : 'missing');

  // ---- PayModal at 320px + en/zh zero-leakage (second bill) ----
  const t2 = await mkOrder(boot.data.tables.find(x => !x.order_id)?.id);
  const cashPart2 = Math.floor(t2.total * 0.4);
  const shortfall2 = t2.total - cashPart2;
  await page.locator('.bottom-nav .bn-item[data-bn="tables"]').tap().catch(async () => {
    await page.locator('.bottom-nav .bn-item[data-bn="more"][aria-haspopup="dialog"]').tap();
    await page.locator('.ms-tile[data-ms="tables"]').tap();
  });
  await page.waitForSelector('.table-card');
  for (const lang of ['my', 'en', 'zh']) {
    await page.evaluate(l => localStorage.setItem('pos_lang', l), lang);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.bottom-nav', { state: 'attached' });
    await page.waitForFunction(l => document.documentElement.lang === l, lang, { timeout: 6000 }).catch(() => {});
    await dismissOverlays();
    await page.setViewportSize({ width: 320, height: 568 });
    await openOrderAndPay();
    await page.locator('.pay-row input').first().fill(String(cashPart2));
    await banner.waitFor();
    const bText = (await banner.innerText()).trim();
    const langOk = lang === 'my' ? bText.includes('အကြွေး') : !/[\u1000-\u109F]/.test(bText);
    const s = await overflow();
    note(`PayModal ${lang} @320 banner + overflow`, langOk && s.over <= 0, `over=${s.over}px text="${bText}"`);
    if (!ok_s(s)) await page.screenshot({ path: `${SHOTS}/credit-ui-pay-${lang}.png` });
    await page.locator('.modal-foot .btn.ghost').tap();
    await dismissOverlays();
    await page.setViewportSize({ width: 390, height: 844 });
  }
  await req(`/api/orders/${t2.id}/void`, { method: 'POST', token: owner.token, body: { reason: 'ui test cleanup' } });

  await browser.close();
} catch (e) {
  console.error('UI-VERIFY FAILED:', e.message);
  if (serverLog) console.error(serverLog.slice(-600));
  process.exitCode = 1;
} finally {
  server.kill();
  await sleep(400);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

function ok_s(s) { return s && s.over <= 0; }

const bad = log.filter(l => l.startsWith('FAIL')).length;
console.log(`\n=== CREDIT UI VERIFY: ${bad}/${log.length} failing ===`);
process.exit(bad ? 1 : 0);
