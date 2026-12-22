/* Printer studio gate — the 2-column Printer Settings screen: six setting rows
   on the left, the real Receipt component rendered from draft settings on the
   right. Proves the live preview reacts to every control, that Save PATCHes
   only changed keys and survives a reload, that the downloaded sample text and
   the server text agree line for line, that a network printer receives the same
   Burmese raster image as Bluetooth, and that the studio stays inside the
   viewport in every language and theme on four device sizes.

   Usage:
     node scripts/verify-printer-studio.mjs
     PS_APP=http://127.0.0.1:3000/ PS_API=http://127.0.0.1:3000 node scripts/verify-printer-studio.mjs
     PS_KEEP=1 node scripts/verify-printer-studio.mjs   (keep screenshots + temp dir)

   Without PS_APP it boots its own throwaway server (isolated POS_DATA_DIR,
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
const KEEP = process.env.PS_KEEP === '1';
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

const owned = process.env.PS_APP ? null : await (async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-printer-studio-'));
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
const APP = process.env.PS_APP || `${owned.base}/`;
const API = process.env.PS_API || owned.base;

fs.mkdirSync(path.join(root, SHOTS), { recursive: true });

/* ---------------- throwaway API + one paid bill (real receipt proof) ---------------- */
const auth = await (async () => {
  for (let i = 0; i < 90; i += 1) {
    try { if ((await fetch(`${API}/api/health`)).ok) break; } catch { /* not up yet */ }
    await sleep(200);
  }
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: process.env.PS_PIN || '1234' }),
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

const LONG_FOOTER = 'ကျေးဇူးတင်ပါသည်။ နောက်တစ်ကြိမ် ထပ်မံ လာရောက်အားပေးပါ။ ဆီထောက်ကြီး မြို့နယ် ဆိုင်ခွဲများတွင်လည်း ဝန်ဆောင်မှု ပေးနေပါသည်။';
const normTs = (s) => s.replace(/Order #(\S+)\s+(\d{4}-\d{2}-\d{2} \d{2}:\d{2})/g, 'Order #$1 <TS>');

/* ESC/POS raster stream → geometry + ink, so the network probes can measure the printed
   image instead of decoding bytes as text. Layout is client/src/receiptRaster.js
   bitmapToEscpos: ESC @, then GS v 0 blocks (bpr × rows), then feed newlines + GS V 0. */
const POP = (() => {
  const a = new Uint8Array(256);
  for (let i = 1; i < 256; i += 1) a[i] = a[i >> 1] + (i & 1);
  return a;
})();
const parseRaster = (buf) => {
  const res = { bytes: buf ? buf.length : 0, blocks: 0, rows: 0, bpr: 0, dots: 0, ink: 0, feed: 0, frames: false };
  if (!buf || buf.length < 12) return res;
  let i = 2;
  while (i + 8 <= buf.length && buf[i] === 0x1d && buf[i + 1] === 0x76 && buf[i + 2] === 0x30) {
    const bpr = buf[i + 4] | (buf[i + 5] << 8);
    const rows = buf[i + 6] | (buf[i + 7] << 8);
    const end = i + 8 + bpr * rows;
    if (!bpr || !rows || end > buf.length) break;
    for (let j = i + 8; j < end; j += 1) res.ink += POP[buf[j]];
    res.blocks += 1; res.rows += rows; res.bpr = bpr;
    i = end;
  }
  res.dots = res.bpr * 8;
  res.feed = buf.length - 3 - i;
  res.frames = buf.subarray(0, 2).toString('latin1') === '\x1b@'
    && buf.subarray(buf.length - 3).toString('latin1') === '\x1dV\x00'
    && res.blocks > 0 && res.feed >= 1
    && buf.subarray(i, buf.length - 3).every((b) => b === 0x0a);
  return res;
};

await api('/api/shifts/open', 'POST', { opening_cash: 100000 });
const settings0 = (await api('/api/settings')).data;
const catId = (await api('/api/categories')).data[0].id;
const dish = (await api('/api/items', 'POST', { category_id: catId, name: 'ပရင့် စမ်းသပ် ဟင်း', price: 2500, cost: 1200, station: 'kitchen' })).data;
const bill = (await api('/api/orders', 'POST', { type: 'takeaway' })).data;
await api(`/api/orders/${bill.id}/items`, 'POST', { itemId: dish.id, qty: 1, price: 2500 });
const sub = 2500;
const due = sub + Math.round(sub * Number(settings0.tax_rate || 0) / 100) + Math.round(sub * Number(settings0.service_rate || 0) / 100);
const paid = await api(`/api/orders/${bill.id}/pay`, 'POST', { discount: 0, ownerPin: '1234', payments: [{ method: 'cash', amount: due, tendered: due }] });
if (paid.status !== 200) throw new Error(`seed bill pay failed: ${JSON.stringify(paid.data)}`);

/* ---------------- browser helpers ---------------- */
const browser = await chromium.launch();

async function newPage({ width, height, theme, lang }) {
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1,
    isMobile: width <= 720, hasTouch: width <= 720, locale: 'my-MM', acceptDownloads: true,
  });
  await ctx.addInitScript(({ auth, theme, lang }) => {
    localStorage.setItem('pos_auth', JSON.stringify(auth));
    localStorage.setItem('pos_lang', lang);
    localStorage.setItem('pos_theme', theme);
    localStorage.setItem('pos_nav_group', 'work');
  }, { auth, theme, lang });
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

const openRow = async (page, key) => {
  await page.locator(`main .pref-row[data-pref="${key}"]`).click();
  await page.waitForSelector('.modal');
  await page.waitForTimeout(150);
};
const closeModal = async (page) => {
  await page.locator('.modal-head [aria-label="close"]').click();
  await page.waitForSelector('.modal', { state: 'detached' });
  await page.waitForTimeout(120);
};
const rowSummary = (page, key) => page.locator(`main .pref-row[data-pref="${key}"] small`).innerText();
const preview = (page) => page.evaluate(() => {
  const el = document.querySelector('.pos-preview .receipt-sheet');
  if (!el) return null;
  const cs = getComputedStyle(el);
  const feed = el.querySelector('.r-feed');
  return {
    style: el.getAttribute('style') || '',
    font: cs.fontSize,
    line: cs.lineHeight,
    color: cs.color,
    bg: cs.backgroundColor,
    width: Math.round(el.getBoundingClientRect().width),
    feedH: feed ? Math.round(feed.getBoundingClientRect().height) : 0,
    feedCount: el.querySelectorAll('.r-feed').length,
    text: el.innerText,
    scrollW: el.scrollWidth,
    clientW: el.clientWidth,
  };
});

/* ---------------- T1: pristine preview on a real paid bill ---------------- */
{
  const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme: 'light', lang: 'my' });
  errs.length = 0;
  const head = await gotoKey(page, 'sales', 1280);
  let r = null;
  if (head !== 'NAV-FAIL') {
    await page.waitForSelector('main .panel.sales-day .list-row', { timeout: 6000 }).catch(() => {});
    await page.locator('main .panel.sales-day .list-row').first().click({ timeout: 4000 }).catch(() => {});
    await page.waitForSelector('.modal .receipt-sheet', { timeout: 5000 }).catch(() => {});
    r = await page.evaluate(() => {
      const el = document.querySelector('.modal .receipt-sheet');
      return el ? { style: el.getAttribute('style') || '', font: getComputedStyle(el).fontSize, bg: getComputedStyle(el).backgroundColor } : null;
    });
  }
  const ok = !!r && /^--r-width:\s*80mm;?$/.test(r.style.trim()) && r.font === '12.5px' && r.bg === 'rgb(255, 255, 255)' && !errs.length;
  note('PS real paid bill renders default receipt (only --r-width: 80mm, 12.5px, white)', ok, r ? JSON.stringify(r) : `head=${head} errs=${errs[0] || ''}`);
  await ctx.close();
}

/* ---------------- T2: structure + pristine preview on the studio ---------------- */
{
  const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme: 'light', lang: 'my' });
  errs.length = 0;
  const head = await gotoKey(page, 'settings-printer', 1280);
  const s = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('main .pref-row')];
    const grid = document.querySelector('main .two-col.printer-studio');
    const sheet = document.querySelector('.pos-preview .receipt-sheet');
    const cs = sheet ? getComputedStyle(sheet) : null;
    const feed = document.querySelector('.pos-preview .r-feed');
    const list = document.querySelector('.printer-studio .list');
    const panel = document.querySelector('.printer-studio .pos-preview');
    return {
      keys: rows.map((b) => b.dataset.pref),
      titles: rows.map((b) => (b.querySelector('strong')?.textContent || '').trim()),
      minH: Math.min(...rows.map((b) => Math.round(b.getBoundingClientRect().height))),
      qbar: document.querySelectorAll('main .data-toolbar.qbar').length,
      headCtrl: document.querySelectorAll('main .page-head button, main .page-head input, main .page-head select').length,
      help: !!document.querySelector('main .printer-help'),
      helpRows: document.querySelectorAll('main .printer-help > div').length,
      cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
      sticky: panel ? getComputedStyle(panel).position : '',
      rightOfList: !!(list && panel && panel.getBoundingClientRect().left > list.getBoundingClientRect().right - 1),
      style: sheet?.getAttribute('style') || '',
      font: cs?.fontSize, color: cs?.color, bg: cs?.backgroundColor,
      width: sheet ? Math.round(sheet.getBoundingClientRect().width) : 0,
      feedH: feed ? Math.round(feed.getBoundingClientRect().height) : 0,
      saveDisabled: document.querySelector('main .qbar-add .btn')?.disabled ?? null,
      badge: document.querySelector('main .qbar-add .badge')?.textContent || '',
      testTool: document.querySelectorAll('main .qbar-tools [data-action="test-print"]').length,
      dlTool: document.querySelectorAll('main .qbar-tools [data-action="download-sample"]').length,
      over: document.documentElement.scrollWidth - window.innerWidth,
    };
  });
  const fails = [];
  if (head === 'NAV-FAIL') fails.push('nav');
  if (s.keys.join(',') !== 'conn,paper,tpl,head,foot,type') fails.push(`keys=${s.keys.join(',')}`);
  if (s.titles.some((x) => !x)) fails.push('empty-title');
  if (s.minH < 48) fails.push(`row-h=${s.minH}`);
  if (s.qbar !== 1) fails.push(`qbar=${s.qbar}`);
  if (s.headCtrl) fails.push(`page-head-controls=${s.headCtrl}`);
  if (!s.help || s.helpRows !== 4) fails.push(`printer-help=${s.help}/${s.helpRows}`);
  if (s.cols !== 2) fails.push(`cols=${s.cols}`);
  if (s.sticky !== 'sticky') fails.push(`sticky=${s.sticky}`);
  if (!s.rightOfList) fails.push('preview-not-right');
  if (!/^--r-width:\s*80mm;?$/.test(s.style.trim())) fails.push(`style=${s.style}`);
  if (s.font !== '12.5px') fails.push(`font=${s.font}`);
  if (s.color !== 'rgb(17, 17, 17)') fails.push(`color=${s.color}`);
  if (s.bg !== 'rgb(255, 255, 255)') fails.push(`bg=${s.bg}`);
  if (Math.abs(s.width - 302) > 3) fails.push(`width=${s.width}`);
  if (s.feedH < 38) fails.push(`feed-h=${s.feedH}`);
  if (s.saveDisabled !== true) fails.push('save-enabled-on-pristine');
  if (s.badge) fails.push(`badge=${s.badge}`);
  if (s.testTool !== 0) fails.push(`test-tool-in-browser=${s.testTool}`);
  if (s.dlTool !== 1) fails.push(`download-tool=${s.dlTool}`);
  if (s.over > 0) fails.push(`overflow=${s.over}`);
  if (errs.length) fails.push(`errors=${errs.slice(0, 2).join(' | ')}`);
  note('PS studio structure + pristine preview', !fails.length, fails.join(' ') || `rows=6 h>=${s.minH} cols=2 width=${s.width} feed=${s.feedH}`);
  if (fails.length || KEEP) await page.screenshot({ path: `${SHOTS}/ps-studio-desktop.png` });

  /* ---------------- T3: every row opens one modal; every control moves summary + preview ---------------- */
  const R = (name, ok, detail = '') => note(`PS ${name}`, ok, detail);

  /* conn */
  await openRow(page, 'conn');
  const segBtns = page.locator('.modal .seg button');
  const connSeg = await segBtns.allInnerTexts();
  const segHeights = await segBtns.evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  await segBtns.nth(1).click();
  await page.waitForTimeout(150);
  const netInputs = page.locator('.modal input');
  const netCount = await netInputs.count();
  await netInputs.nth(0).fill('192.168.1.50');
  await netInputs.nth(1).fill('9105');
  await page.waitForTimeout(120);
  await closeModal(page);
  const connSum = await rowSummary(page, 'conn');
  R('conn row: 4 modes, network fields reach summary', connSeg.length === 4 && Math.min(...segHeights) >= 44 && netCount >= 2
    && connSum.includes('192.168.1.50:9105'), `${connSeg.length} segs h=${Math.min(...segHeights)} netInputs=${netCount} sum="${connSum}"`);

  /* paper */
  await openRow(page, 'paper');
  const paperLabels = await page.locator('.modal .seg button').allInnerTexts();
  await page.locator('.modal .seg button').nth(0).click();
  await page.waitForTimeout(150);
  await closeModal(page);
  let pv = await preview(page);
  const paperSum = await rowSummary(page, 'paper');
  R('paper row: 58mm shrinks preview to 219px + summary', paperLabels[0].trim() === '58mm' && Math.abs(pv.width - 219) <= 3
    && paperSum.trim() === '58mm', `sum="${paperSum}" width=${pv.width} labels=${paperLabels.join('/')}`);

  /* tpl: compact removes address/phone + add-on, switches drop table name + payments */
  await openRow(page, 'tpl');
  const tplSeg = await page.locator('.modal .seg button').allInnerTexts();
  await page.locator('.modal .seg button').nth(1).click();
  await page.waitForTimeout(150);
  pv = await preview(page);
  const compactOk = !pv.text.includes('☎') && !pv.text.includes('ကြက်ဥပြုတ်');
  // showTable off → dine-in bill keeps its type row with the fallback label
  const sw = page.locator('.modal .pref-toggle-row .switch');
  const swCount = await sw.count();
  const typeBefore = await page.evaluate(() => {
    const row = [...document.querySelectorAll('.pos-preview .receipt-sheet .r-row')]
      .find((r) => (r.children[0]?.textContent || '').trim() === 'အမျိုးအစား');
    return row ? (row.children[1]?.textContent || '').trim() : null;
  });
  const payBefore = (pv.text.match(/KBZPay/g) || []).length;
  await sw.nth(0).click();
  await page.waitForTimeout(120);
  await page.locator('.modal .pref-toggle-row .switch').nth(4).click();
  await page.waitForTimeout(150);
  await closeModal(page);
  pv = await preview(page);
  const tplType = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.pos-preview .receipt-sheet .r-row')]
      .filter((r) => (r.children[0]?.textContent || '').trim() === 'အမျိုးအစား');
    return { n: rows.length, val: rows[0] ? (rows[0].children[1]?.textContent || '').trim() : '' };
  });
  const payAfter = (pv.text.match(/KBZPay/g) || []).length;
  const tplSum = await rowSummary(page, 'tpl');
  R('tpl row: compact hides address/phone/addon; toggles drop table name + payments; type row kept',
    tplSeg.length === 2 && compactOk && swCount === 6 && typeBefore === 'VIP-1'
    && tplType.n === 1 && tplType.val !== 'VIP-1' && !!tplType.val && payBefore > 0 && payAfter === 0
    && tplSum.includes('3/6'),
    `compact=${compactOk} switches=${swCount} type=${typeBefore}->${tplType.val} (rows=${tplType.n}) pay=${payBefore}->${payAfter} sum="${tplSum}"`);

  /* type: font size, line spacing, ink, feed */
  await openRow(page, 'type');
  const segs = page.locator('.modal .seg');
  await segs.nth(0).locator('button').nth(2).click();
  await page.waitForTimeout(120);
  await page.locator('.modal .seg').nth(1).locator('button').nth(2).click();
  await page.waitForTimeout(120);
  await page.locator('.modal .seg').nth(2).locator('button').nth(2).click();
  await page.waitForTimeout(120);
  await page.locator('.modal input[type="range"]').evaluate((el) => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, '5');
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.waitForTimeout(150);
  await closeModal(page);
  pv = await preview(page);
  const typeSum = await rowSummary(page, 'type');
  R('type row: large font 14px, relaxed 24.5px, dark ink, feed 5 lines',
    pv.font === '14px' && pv.line === '24.5px' && pv.color === 'rgb(0, 0, 0)' && pv.feedH >= 76 && /5$/.test(typeSum.trim()),
    `font=${pv.font} line=${pv.line} color=${pv.color} feedH=${pv.feedH} sum="${typeSum}"`);

  /* head: header title + tagline */
  await openRow(page, 'head');
  const hInputs = page.locator('.modal input');
  await hInputs.nth(0).fill('MY SHOP');
  await hInputs.nth(1).fill('Tag line');
  await page.waitForTimeout(150);
  await closeModal(page);
  const headInfo = await page.evaluate(() => ({
    shop: document.querySelector('.pos-preview .r-shop')?.textContent || '',
    tag: document.querySelector('.pos-preview .r-tagline')?.textContent || '',
  }));
  const headSum = await rowSummary(page, 'head');
  R('head row: title + tagline update preview and summary',
    headInfo.shop === 'MY SHOP' && headInfo.tag === 'Tag line' && headSum.includes('MY SHOP'),
    `shop="${headInfo.shop}" tag="${headInfo.tag}" sum="${headSum}"`);

  /* foot: footer textarea */
  await openRow(page, 'foot');
  await page.locator('.modal textarea').nth(0).fill('ကျေးဇူးတင်ပါသည်');
  await page.waitForTimeout(150);
  await closeModal(page);
  pv = await preview(page);
  const footSum = await rowSummary(page, 'foot');
  R('foot row: textarea reaches preview + summary',
    pv.text.includes('ကျေးဇူးတင်ပါသည်') && footSum.includes('ကျေးဇူးတင်'),
    `sum="${footSum}"`);

  /* foot: owner-editable alcohol warning (receipt_alcohol_note) */
  await openRow(page, 'foot');
  const noteBox = page.locator('.modal textarea').nth(1);
  const noteDefault = await noteBox.inputValue();
  await noteBox.fill('အသက် ၂၁ နှစ်အောက် မရောင်းရ');
  await page.waitForTimeout(150);
  await closeModal(page);
  pv = await preview(page);
  const ownOk = pv.text.includes('အသက် ၂၁ နှစ်အောက် မရောင်းရ') && !pv.text.includes('၁၈ နှစ်အောက်');
  await openRow(page, 'foot');
  await page.locator('.modal textarea').nth(1).fill('');
  await page.waitForTimeout(150);
  await closeModal(page);
  pv = await preview(page);
  const offOk = !pv.text.includes('၁၈ နှစ်အောက်') && !pv.text.includes('မရောင်းရ');
  R('foot row: alcohol note prefilled, editable, and empty hides it',
    noteDefault.includes('၁၈ နှစ်အောက်') && ownOk && offOk,
    `default="${noteDefault.slice(0, 24)}" own=${ownOk} off=${offOk}`);

  /* dirty indicator drives the CTA + badge */
  const dirty = await page.evaluate(() => ({
    disabled: document.querySelector('main .qbar-add .btn')?.disabled ?? null,
    badge: document.querySelector('main .qbar-add .badge')?.textContent || '',
    panelBadge: document.querySelector('.pos-preview .panel-head .badge')?.textContent || '',
  }));
  R('draft changes enable Save and show the unsaved badge',
    dirty.disabled === false && Number(dirty.badge) >= 5 && /\d/.test(dirty.panelBadge),
    JSON.stringify(dirty));
  if (KEEP) await page.screenshot({ path: `${SHOTS}/ps-studio-dirty.png` });
  await ctx.close();
}

/* ---------------- T4: save PATCHes only changed keys, persists across reload ---------------- */
let tcpCapture = null;
{
  const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme: 'light', lang: 'my' });
  errs.length = 0;
  await gotoKey(page, 'settings-printer', 1280);
  const patches = [];
  page.on('request', (req) => {
    if (req.method() === 'PATCH' && req.url().endsWith('/api/settings')) {
      try { patches.push(req.postDataJSON()); } catch { patches.push(null); }
    }
  });

  await openRow(page, 'paper');
  await page.locator('.modal .seg button').nth(0).click();
  await page.waitForTimeout(120);
  await closeModal(page);
  await openRow(page, 'foot');
  await page.locator('.modal textarea').nth(0).fill(LONG_FOOTER);
  await page.waitForTimeout(120);
  await closeModal(page);

  const dirtyBefore = await page.evaluate(() => ({
    disabled: document.querySelector('main .qbar-add .btn')?.disabled ?? null,
    badge: document.querySelector('main .qbar-add .badge')?.textContent || '',
  }));
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith('/api/settings') && r.request().method() === 'PATCH'),
    page.locator('main .qbar-add .btn').click(),
  ]);
  await page.waitForTimeout(600);
  const afterSave = await page.evaluate(() => ({
    disabled: document.querySelector('main .qbar-add .btn')?.disabled ?? null,
    badge: document.querySelector('main .qbar-add .badge')?.textContent || '',
    panelBadge: document.querySelector('.pos-preview .panel-head .badge')?.textContent || '',
    toast: document.querySelector('.toast')?.textContent || '',
  }));
  const body = patches[0] || {};
  const keys = Object.keys(body).sort().join(',');
  const saved = (await api('/api/settings')).data;
  const patchOk = patches.length === 1 && keys === 'footer,receipt_printer_width'
    && body.receipt_printer_width === '58' && body.footer === LONG_FOOTER;
  const savedOk = saved.receipt_printer_width === '58' && saved.footer === LONG_FOOTER;
  const uiOk = dirtyBefore.disabled === false && dirtyBefore.badge.trim() === '2'
    && afterSave.disabled === true && !afterSave.badge && !afterSave.panelBadge;
  note('PS save PATCHes only changed keys and clears dirty state', patchOk && savedOk && uiOk && !errs.length,
    `patches=${patches.length} keys=${keys} saved=${saved.receipt_printer_width} dirty=${JSON.stringify(dirtyBefore)}->${JSON.stringify(afterSave)} ${errs[0] || ''}`);

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2000 }).catch(() => {});
  await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 1500 }).catch(() => {});
  await page.waitForTimeout(300);
  await gotoKey(page, 'settings-printer', 1280);
  const pv = await preview(page);
  const paperSum = await rowSummary(page, 'paper');
  const footSum = await rowSummary(page, 'foot');
  const fit = await page.evaluate(() => {
    const sheet = document.querySelector('.pos-preview .receipt-sheet');
    const nodes = [...sheet.querySelectorAll('.r-row span, .r-center.r-small, .r-shop, .r-tagline')];
    return {
      sheet: [sheet.scrollWidth, sheet.clientWidth],
      clipped: nodes.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => (n.textContent || '').slice(0, 16)),
    };
  });
  const persistOk = paperSum.trim() === '58mm' && Math.abs(pv.width - 219) <= 3
    && /--r-width:\s*58mm/.test(pv.style) && pv.text.includes('ကျေးဇူးတင်ပါသည်')
    && footSum.includes('ကျေးဇူးတင်');
  note('PS saved 58mm + long Burmese footer survive reload', persistOk && !errs.length, `paper="${paperSum}" foot="${footSum.slice(0, 30)}" width=${pv.width} ${errs[0] || ''}`);
  note('PS long Burmese footer at 58mm has no clipped lines', fit.sheet[0] <= fit.sheet[1] + 1 && !fit.clipped.length,
    `sheet=${fit.sheet.join('/')} clipped=${fit.clipped.join(',')}`);

  /* ---------------- T5: network mode sends the draft as a raster image; download === server text ---------------- */
  const captures = [];
  const tcpSrv = net.createServer((sock) => {
    const chunks = [];
    sock.on('data', (c) => chunks.push(c));
    sock.on('end', () => captures.push(Buffer.concat(chunks)));
  });
  await new Promise((r) => tcpSrv.listen(0, '127.0.0.1', r));
  const tcpPort = tcpSrv.address().port;
  const waitCapture = async (n) => {
    for (let i = 0; i < 55 && captures.length < n; i += 1) await sleep(150);
    return captures[n - 1] || null;
  };
  /* the request body is what the browser drew, the socket is what the printer got */
  const posted = [];
  const onPrintReq = (rq) => {
    if (rq.method() !== 'POST' || !rq.url().endsWith('/api/print/test')) return;
    try { posted.push(rq.postDataJSON()); } catch { /* body already streamed */ }
  };
  page.on('request', onPrintReq);

  /* the connection itself is saved settings (runPrinter contract); only text options ride the draft */
  const netSave = await api('/api/settings', 'PATCH', {
    printer_mode: 'network', printer_host: '127.0.0.1', printer_port: String(tcpPort),
  });
  if (netSave.status !== 200) throw new Error(`could not seed network mode: ${JSON.stringify(netSave.data)}`);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForTimeout(300);
  await gotoKey(page, 'settings-printer', 1280);

  await openRow(page, 'paper');
  await page.locator('.modal .seg button').nth(3).click();
  await page.waitForTimeout(120);
  await closeModal(page);

  /* draft-only alcohol note wording must ride the test-print options to the printer */
  await openRow(page, 'foot');
  await page.locator('.modal textarea').nth(1).fill('ALC-NOTE-DRAFT-9');
  await page.waitForTimeout(120);
  await closeModal(page);

  /* draft-only shop-phone off must reach the ESC/POS wire too (TEST_OPTION_KEYS) */
  await openRow(page, 'tpl');
  await page.locator('.modal .pref-toggle-row .switch').nth(5).click();
  await page.waitForTimeout(150);
  await closeModal(page);
  const phoneOffPreview = await preview(page);

  const toolCount = await page.locator('main .qbar-tools [data-action="test-print"]').count();
  await page.locator('main .qbar-tools [data-action="test-print"]').click();
  for (let i = 0; i < 20 && (await page.locator('main .qbar-tools [data-action="test-print"]').disabled); i += 1) await sleep(100);
  const wire = await waitCapture(1);
  const reqBody = posted[0] || {};
  const rOff = parseRaster(wire);
  const textOnWire = !!wire && (wire.includes('Order #') || wire.includes('ALC-NOTE-DRAFT-9') || wire.includes('Subtotal'));
  const relayOk = !!wire && !!reqBody.raster && Buffer.compare(wire, Buffer.from(reqBody.raster, 'base64')) === 0;

  const [download] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    page.locator('main .qbar-tools [data-action="download-sample"]').click(),
  ]);
  const dlName = download.suggestedFilename();
  const dlPath = await download.path();
  const dlRaw = fs.readFileSync(dlPath, 'utf8');
  const dlText = dlRaw.replace(/^\uFEFF/, '');
  const rule = (dlText.split('\n').find((l) => /^-+$/.test(l)) || '').length;
  const afterDraft = (await api('/api/settings')).data;

  /* the same draft options, rendered by the server text builder (GET is the only
     route that returns it) — client and server must still agree line for line */
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(reqBody.options || {})) qs.set(k, String(v));
  const serverText = (await api(`/api/print/test?${qs}`)).data?.text || '';
  const parityOk = dlText.length > 0 && serverText.length > 0 && normTs(dlText) === normTs(serverText);

  note('PS test print uses draft options: A4 raster on the wire + A4 48-col rule in the download',
    rOff.frames && rOff.dots === 576 && rOff.rows > 300 && rOff.ink > 2000 && toolCount === 1 && rule === 48,
    `tool=${toolCount} wire=${!!wire} frame=${rOff.frames} dots=${rOff.dots} blocks=${rOff.blocks} rows=${rOff.rows} ink=${rOff.ink} rule=${rule}`);
  note('PS network wire is a raster image, not receipt text bytes', !!wire && !textOnWire,
    `plaintext=${textOnWire} bytes=${rOff.bytes}`);
  note('PS server relays the browser raster to the printer byte for byte', relayOk,
    `posted=${!!reqBody.raster} wire=${rOff.bytes} posted_bytes=${reqBody.raster ? Buffer.from(reqBody.raster, 'base64').length : 0}`);
  note('PS downloaded sample text === server GET /api/print/test option text', parityOk && /^receipt-sample-\w+\.txt$/.test(dlName),
    `file=${dlName} dl=${dlText.length} srv=${serverText.length}` + (parityOk ? '' : `\n--- dl ---\n${JSON.stringify(normTs(dlText).slice(0, 200))}\n--- srv ---\n${JSON.stringify(normTs(serverText).slice(0, 200))}`));
  note('PS draft alcohol note reaches the download and the server text',
    dlText.includes('ALC-NOTE-DRAFT-9') && serverText.includes('ALC-NOTE-DRAFT-9') && !dlText.includes('၁၈ နှစ်အောက်'),
    `dl=${dlText.includes('ALC-NOTE-DRAFT-9')} srv=${serverText.includes('ALC-NOTE-DRAFT-9')}`);
  note('PS test print did not persist draft keys', afterDraft.receipt_printer_width === '58' && afterDraft.footer === LONG_FOOTER && afterDraft.printer_mode === 'network' && !errs.length,
    `width=${afterDraft.receipt_printer_width} mode=${afterDraft.printer_mode} ${errs[0] || ''}`);

  /* malformed or oversized rasters must fail before the socket opens */
  const before = captures.length;
  const badRaster = await api('/api/print/test', 'POST', { raster: Buffer.from('plain text, not escpos at all').toString('base64') });
  const shortRaster = await api('/api/print/test', 'POST', { raster: Buffer.from('hi').toString('base64') });
  const hugeRaster = await api('/api/print/test', 'POST', { raster: 'A'.repeat(6 * 1024 * 1024 + 16) });
  note('PS malformed raster is refused with 400 and never reaches the printer',
    badRaster.status === 400 && shortRaster.status === 400 && hugeRaster.status === 400
    && captures.length === before,
    `bad=${badRaster.status}:${badRaster.data?.error} short=${shortRaster.status}:${shortRaster.data?.error} huge=${hugeRaster.status}:${hugeRaster.data?.error} caps=${captures.length}`);

  /* flip the same draft flag back on — the number returns to screen, bytes and image */
  await openRow(page, 'tpl');
  await page.locator('.modal .pref-toggle-row .switch').nth(5).click();
  await page.waitForTimeout(150);
  await closeModal(page);
  const [dl2] = await Promise.all([
    page.waitForEvent('download', { timeout: 8000 }),
    page.locator('main .qbar-tools [data-action="download-sample"]').click(),
  ]);
  const dl2Text = fs.readFileSync(await dl2.path(), 'utf8').replace(/^\uFEFF/, '');
  const pv2 = await preview(page);
  await page.locator('main .qbar-tools [data-action="test-print"]').click();
  const wire2 = await waitCapture(2);
  const rOn = parseRaster(wire2);
  const PHONE_MARK = '09-450022334';
  page.off('request', onPrintReq);
  tcpSrv.close();
  note('PS draft shop-phone off hides the number on screen, download and server text',
    !phoneOffPreview.text.includes('☎') && !dlText.includes(PHONE_MARK) && !serverText.includes(PHONE_MARK),
    `screen=${phoneOffPreview.text.includes('☎')} dl=${dlText.includes(PHONE_MARK)} srv=${serverText.includes(PHONE_MARK)}`);
  note('PS draft shop-phone on prints the number again and grows the raster',
    pv2.text.includes('☎') && dl2Text.includes(`Tel: ${PHONE_MARK}`) && rOn.frames && rOn.rows > rOff.rows + 20,
    `screen=${pv2.text.includes('☎')} dl=${dl2Text.includes(`Tel: ${PHONE_MARK}`)} rows=${rOff.rows}->${rOn.rows}`);

  /* back to browser mode so T6 sees the saved default */
  await api('/api/settings', 'PATCH', { printer_mode: 'browser' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForTimeout(300);
  await gotoKey(page, 'settings-printer', 1280);
  const toolsAfterReload = await page.locator('main .qbar-tools [data-action="test-print"]').count();
  await openRow(page, 'tpl');
  await page.locator('.modal .pref-toggle-row .switch').nth(0).click();
  await page.waitForTimeout(150);
  await closeModal(page);
  const trap = await page.evaluate(() => {
    const rows = [...document.querySelectorAll('.pos-preview .receipt-sheet .r-row')]
      .filter((r) => (r.children[0]?.textContent || '').trim() === 'အမျိုးအစား');
    return {
      n: rows.length,
      val: rows[0] ? (rows[0].children[1]?.textContent || '').trim() : '',
      hasTable: (document.querySelector('.pos-preview .receipt-sheet')?.innerText || '').includes('VIP-1'),
    };
  });
  note('PS show_table=false keeps the type row (table name -> fallback label)', toolsAfterReload === 0 && trap.n === 1 && trap.val !== 'VIP-1' && !!trap.val && !trap.hasTable,
    `typeRow=${trap.n} val="${trap.val}" vip1=${trap.hasTable} testTool=${toolsAfterReload}`);
  await ctx.close();
}

/* ---------------- T7: matrix — 4 sizes x light/dark x my/en/zh ---------------- */
const MYAN = /[\u1000-\u109F\uAA60-\uAA7F]/;
const MATRIX = [
  { name: '1280x800', width: 1280, height: 800 },
  { name: '1600x900', width: 1600, height: 900 },
  { name: '390x844', width: 390, height: 844 },
  { name: '320x568', width: 320, height: 568 },
];
for (const vp of MATRIX) {
  for (const theme of ['light', 'dark']) {
    for (const lang of ['my', 'en', 'zh']) {
      const { ctx, page, errs } = await newPage({ width: vp.width, height: vp.height, theme, lang });
      errs.length = 0;
      const head = await gotoKey(page, 'settings-printer', vp.width);
      const m = await page.evaluate(() => {
        const sheet = document.querySelector('.pos-preview .receipt-sheet');
        const cs = sheet ? getComputedStyle(sheet) : null;
        const grid = document.querySelector('.printer-studio');
        const rows = [...document.querySelectorAll('main .pref-row')].filter((r) => r.getBoundingClientRect().height > 0);
        const list = document.querySelector('.printer-studio .list');
        const panel = document.querySelector('.printer-studio .pos-preview');
        const rgb = cs ? (cs.color.match(/\d+/g) || []).map(Number) : [];
        return {
          over: document.documentElement.scrollWidth - window.innerWidth,
          bg: cs?.backgroundColor || '',
          ink: rgb.length >= 3 ? rgb[0] + rgb[1] + rgb[2] : 999,
          rows: rows.length,
          minRow: Math.min(...rows.map((r) => Math.round(r.getBoundingClientRect().height))),
          cols: grid ? getComputedStyle(grid).gridTemplateColumns.split(' ').length : 0,
          sticky: panel ? getComputedStyle(panel).position : '',
          below: !!(list && panel && panel.getBoundingClientRect().top >= list.getBoundingClientRect().bottom - 2),
          texts: {
            h2: document.querySelector('main h2')?.textContent || '',
            ptFull: document.querySelector('.pt-full')?.textContent || '',
            panelH3: [...document.querySelectorAll('main .panel-head h3')].map((e) => e.textContent || ''),
            rowTitles: rows.map((r) => r.querySelector('strong')?.textContent || ''),
            rowSums: rows.filter((r) => !['head', 'foot'].includes(r.dataset.pref)).map((r) => r.querySelector('small')?.textContent || ''),
            hint: document.querySelector('.pos-preview-hint')?.textContent || '',
            help: [...document.querySelectorAll('main .printer-help strong, main .printer-help span')].map((e) => e.textContent || ''),
          },
        };
      });
      let modalTexts = null;
      if (lang !== 'my') {
        await openRow(page, 'conn');
        modalTexts = await page.evaluate(() => ({
          head: document.querySelector('.modal-head h3')?.textContent || '',
          segs: [...document.querySelectorAll('.modal .seg button')].map((b) => b.textContent || ''),
          hints: [...document.querySelectorAll('.modal .hint')].map((e) => e.textContent || ''),
        }));
        await closeModal(page);
      }
      const fails = [];
      if (head === 'NAV-FAIL') fails.push('nav');
      if (m.over > 0) fails.push(`overflow=${m.over}`);
      if (m.bg !== 'rgb(255, 255, 255)') fails.push(`sheet-bg=${m.bg}`);
      if (m.ink > 240) fails.push(`sheet-ink=${m.ink}`);
      if (m.rows !== 6) fails.push(`rows=${m.rows}`);
      if (m.minRow < 48) fails.push(`row-h=${m.minRow}`);
      if (m.cols !== (vp.width >= 1024 ? 2 : 1)) fails.push(`cols=${m.cols}`);
      if (vp.width >= 1024 && m.sticky !== 'sticky') fails.push(`sticky=${m.sticky}`);
      if (vp.width < 1024 && !m.below) fails.push('preview-not-below');
      if (errs.length) fails.push(`errors=${errs.length}:${errs[0].slice(0, 50)}`);
      if (lang !== 'my') {
        const pool = [
          ['h2', m.texts.h2], ['ptFull', m.texts.ptFull], ['hint', m.texts.hint],
          ...m.texts.panelH3.map((x, i) => [`panelH3#${i}`, x]),
          ...m.texts.rowTitles.map((x, i) => [`rowTitle#${i}`, x]),
          ...m.texts.rowSums.map((x, i) => [`rowSum#${i}`, x]),
          ...m.texts.help.map((x, i) => [`help#${i}`, x]),
          ['modal.head', modalTexts.head],
          ...modalTexts.segs.map((x, i) => [`modal.seg#${i}`, x]),
          ...modalTexts.hints.map((x, i) => [`modal.hint#${i}`, x]),
        ];
        const leaks = pool.filter(([, txt]) => MYAN.test(txt || '')).map(([k, txt]) => `${k}=${String(txt).slice(0, 16)}`);
        if (leaks.length) fails.push(`myanmar-in-${lang}=${leaks.join(';')}`);
        if (!m.texts.h2.trim()) fails.push('empty-h2');
      }
      note(`PS matrix ${vp.name}/${theme}/${lang}`, !fails.length,
        fails.join(' ') || `cols=${m.cols} rows=${m.rows} h>=${m.minRow}${vp.width >= 1024 ? ' sticky' : ' stacked'}`);
      if (fails.length || KEEP) await page.screenshot({ path: `${SHOTS}/ps-${vp.name}-${theme}-${lang}.png` });
      await ctx.close();
    }
  }
}

/* ---------------- PS forget/unpair: the Forget button clears a stuck BLE pairing ---------------- */
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, locale: 'my-MM' });
  await ctx.addInitScript((a) => {
    localStorage.setItem('pos_auth', JSON.stringify(a));
    localStorage.setItem('pos_lang', 'my');
    localStorage.setItem('pos_theme', 'light');
    localStorage.setItem('pos_nav_group', 'work');
    // pre-seed a stuck pairing so the badge + Forget button render even with no real BLE adapter
    localStorage.setItem('pos_ble_printer', JSON.stringify({ id: 'stuck-ycp801', name: 'YCP-801' }));
  }, auth);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2500 }).catch(() => {});
  await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(300);
  await gotoKey(page, 'settings-printer', 1280);
  await openRow(page, 'conn');
  await page.locator('.modal .seg button').nth(3).click(); // Bluetooth mode
  await page.waitForTimeout(200);
  const before = await page.evaluate(() => ({
    forget: document.querySelectorAll('.modal [data-action="ble-forget"]').length,
    forgetText: (document.querySelector('.modal [data-action="ble-forget"]')?.textContent || '').trim(),
    badges: document.querySelectorAll('.modal .badge').length,
    stored: localStorage.getItem('pos_ble_printer'),
  }));
  await page.locator('.modal [data-action="ble-forget"]').click();
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({
    forget: document.querySelectorAll('.modal [data-action="ble-forget"]').length,
    badges: document.querySelectorAll('.modal .badge').length,
    stored: localStorage.getItem('pos_ble_printer'),
    toast: (document.querySelector('.toast')?.textContent || '').trim(),
  }));
  const fails = [];
  if (before.forget !== 1) fails.push(`forgetButtons=${before.forget}`);
  if (before.forgetText !== 'ဖြုတ်မည်') fails.push(`label=${before.forgetText}`);
  if (before.badges !== 1) fails.push(`badgesBefore=${before.badges}`);
  if (!before.stored) fails.push('pairing-not-seeded');
  if (after.forget !== 0 || after.badges !== 0) fails.push(`survived forget=${after.forget}/${after.badges}`);
  if (after.stored !== null) fails.push(`storage=${after.stored}`);
  if (!/ဖြုတ်ပြီး/.test(after.toast)) fails.push(`toast=${after.toast}`);
  if (errs.length) fails.push(`errors=${errs.slice(0, 2).join(' | ')}`);
  note('PS forget/unpair clears a stuck BLE pairing', !fails.length, fails.join(' ') || `label=${before.forgetText} storageCleared toast="${after.toast}"`);
  if (fails.length || KEEP) await page.screenshot({ path: `${SHOTS}/ps-forget.png` });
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
console.log(`\n=== PRINTER STUDIO: ${bad}/${log.length} failing ===`);
process.exit(bad ? 1 : 0);
