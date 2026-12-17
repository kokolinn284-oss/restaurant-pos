import { chromium } from 'playwright';
import fs from 'node:fs';
const APP = 'http://127.0.0.1:5173/';
const API = 'http://127.0.0.1:3000';
const PINS = { owner: '1234', cashier: '1111', waiter: '2222' };
const SHOTS = 'data/verify-shots';
const sessions = {};
for (const [role, pin] of Object.entries(PINS)) {
  sessions[role] = await (await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) })).json();
}
const browser = await chromium.launch();
const log = [];
const note = (t, ok, d = '') => { log.push(`${ok ? 'PASS' : 'FAIL'} ${t}${d ? ' :: ' + d : ''}`); console.log(log[log.length - 1]); };

async function open(role, w, h, hash = '') {
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'my-MM' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  const errs = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  if (role) await page.addInitScript(s => localStorage.setItem('pos_auth', JSON.stringify(s)), sessions[role]);
  await page.goto(APP + hash, { waitUntil: 'domcontentloaded' });
  return { ctx, page, errs };
}
const rect = p => p.evaluate(() => {
  const g = s => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), rt: Math.round(r.right), vis: r.width > 0 && r.height > 0 }; };
  const nav = document.querySelector('.bottom-nav');
  return {
    vh: innerHeight, vw: innerWidth,
    bar: nav ? { ...g('.bottom-nav'), display: getComputedStyle(nav).display } : null,
    tray: g('.catalog-floating-tray-bar'), toast: g('.catalog-toast'), fab: g('.cart-fab'),
    inOrder: !!document.querySelector('.app.in-order'),
    activeBn: document.querySelector('.bottom-nav .bn-item.active')?.dataset.bn || null,
    activeCount: document.querySelectorAll('.bottom-nav .bn-item.active').length,
    hOverflow: document.documentElement.scrollWidth - innerWidth
  };
});

/* T1 in-order hides the bar */
{
  const { ctx, page, errs } = await open('cashier', 390, 844);
  await page.waitForSelector('.bottom-nav', { timeout: 12000 });
  await page.locator('.bottom-nav .bn-item[data-bn="tables"]').first().tap();
  await page.waitForTimeout(700);
  await page.locator('.table-card').first().tap();
  await page.waitForTimeout(900);
  const s = await rect(page);
  await page.screenshot({ path: `${SHOTS}/t1-in-order.png` });
  note('T1 order view hides bottom bar', s.inOrder && s.bar?.display === 'none', `inOrder=${s.inOrder} barDisplay=${s.bar?.display} errs=${errs.length}`);
  await ctx.close();
}

/* T2 in-app catalog: tray must clear the bar (phone + tablet widths) */
for (const [w, h] of [[390, 844], [768, 1024]]) {
  const { ctx, page, errs } = await open('owner', w, h);
  await page.waitForSelector('.bottom-nav', { timeout: 12000 });
  await page.locator('.bottom-nav .bn-item[data-bn="more"]').tap({ timeout: 4000 }).catch(() => { });
  await page.waitForTimeout(600);
  const picked = await page.locator('.ms-tile[data-ms="catalog"]').tap({ timeout: 4000 })
    .then(() => true).catch(() => false);
  await page.waitForTimeout(1200);
  await page.locator('.catalog-card-grid .cfc-card, .catalog-card-grid > div, .catalog-card-grid article').first().tap().catch(() => { });
  await page.waitForTimeout(700);
  await page.locator('.cdm-submit').first().tap().catch(() => { });
  await page.waitForTimeout(900);
  const s = await rect(page);
  await page.screenshot({ path: `${SHOTS}/t2-catalog-inapp-${w}.png` });
  const clears = s.tray && s.bar && s.tray.b <= s.bar.t + 2;
  note(`T2 in-app catalog @${w} picked from sheet`, picked && !!s.tray, `picked=${picked} tray=${!!s.tray} errs=${errs.length}`);
  note(`T2 in-app tray clears bottom bar @${w}`, !!clears, s.tray && s.bar ? `trayBottom=${s.tray.b} barTop=${s.bar.t} gap=${s.bar.t - s.tray.b}` : 'missing');
  note(`T2 toast above tray @${w}`, !s.toast || (s.tray && s.toast.b <= s.tray.t + 2), s.toast ? `toastBottom=${s.toast.b} trayTop=${s.tray?.t}` : 'no toast rendered');
  note(`T2 no h-overflow @${w}`, s.hOverflow <= 0, `${s.hOverflow}px`);
  await ctx.close();
}

/* T3 standalone catalog (no POS chrome) */
{
  const { ctx, page, errs } = await open(null, 390, 844, '#/catalog');
  await page.waitForSelector('.catalog-card-grid .cfc-card, .catalog-card-grid > div, .catalog-card-grid article', { timeout: 12000 }).catch(() => { });
  await page.locator('.catalog-card-grid .cfc-card, .catalog-card-grid > div, .catalog-card-grid article').first().tap().catch(() => { });
  await page.waitForTimeout(600);
  await page.locator('.cdm-submit').first().tap().catch(() => { });
  await page.waitForTimeout(900);
  const s = await rect(page);
  await page.screenshot({ path: `${SHOTS}/t3-catalog-standalone.png` });
  const deadGap = s.tray ? s.vh - s.tray.b : null;
  note('T3 standalone catalog has no bottom bar', !s.bar || s.bar.display === 'none', `bar=${JSON.stringify(s.bar)} errs=${errs.length}`);
  note('T3 standalone tray sits near screen edge', deadGap !== null && deadGap <= 20, `gapBelowTray=${deadGap}px`);
  await ctx.close();
}

/* T5 desktop sidebar sales badge */
{
  const { ctx, page, errs } = await open('owner', 1280, 800);
  await page.waitForSelector('.bottom-nav', { state: 'detached', timeout: 8000 }).catch(() => { });
  const d = await page.evaluate(() => {
    const el = [...document.querySelectorAll('.nav-count')].map(n => ({ txt: n.textContent.trim(), info: n.classList.contains('is-info'), host: n.closest('button')?.textContent.trim().slice(0, 22) }));
    return { counts: el, barDisplay: document.querySelector('.bottom-nav') ? getComputedStyle(document.querySelector('.bottom-nav')).display : 'absent' };
  });
  await page.screenshot({ path: `${SHOTS}/t5-desktop.png` });
  note('T5 desktop sales badge is-info', d.counts.some(c => c.info), JSON.stringify(d.counts.slice(0, 4)) + ` bar=${d.barDisplay} errs=${errs.length}`);
  await ctx.close();
}

/* T6 sheet page lights only the More button */
{
  const { ctx, page, errs } = await open('owner', 390, 844);
  await page.waitForSelector('.bottom-nav', { timeout: 12000 });
  await page.locator('.bottom-nav .bn-item[data-bn="more"]').tap({ timeout: 4000 }).catch(() => { });
  await page.waitForTimeout(500);
  await page.locator('.ms-tile[data-ms="inventory"]').tap({ timeout: 4000 }).catch(() => { });
  await page.waitForTimeout(900);
  const s = await rect(page);
  await page.screenshot({ path: `${SHOTS}/t6-sheet-page.png` });
  note('T6 off-bar page: only More button active', s.activeCount === 1 && s.activeBn === 'more', `activeCount=${s.activeCount} active=${s.activeBn} errs=${errs.length}`);
  await ctx.close();
}

await browser.close();
console.log('\n=== PHASE 2 ===');
console.log(log.join('\n'));
