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
const note = (t, ok, d = '') => { const line = `${ok ? 'PASS' : 'FAIL'} ${t}${d ? ' :: ' + d : ''}`; log.push(line); console.log(line); };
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
const sheetPick = async (page, key) =>
  page.locator(`.ms-tile[data-ms="${key}"]`).tap({ timeout: 4000 }).then(() => key).catch(() => null);

/* T6b sheet navigation: exactly one active tile, on the right control */
for (const [role, key, expectActive] of [
  ['owner', 'inventory', 'more'],
  ['owner', 'reports', 'more'],
  ['waiter', 'kitchen', 'kitchen']
]) {
  const { ctx, page, errs } = await open(role, 390, 844);
  await page.waitForSelector('.bottom-nav', { timeout: 12000 });
  await page.locator('.bottom-nav .bn-item[data-bn="more"]').tap({ timeout: 4000 }).catch(() => { });
  await page.waitForTimeout(600);
  const picked = await sheetPick(page, key);
  await page.waitForTimeout(1100);
  const s = await page.evaluate(() => ({
    actives: [...document.querySelectorAll('.bottom-nav .bn-item.active')].map(e => e.dataset.bn),
    sheetOpen: !!document.querySelector('[class*="sheet"]'),
    hOverflow: document.documentElement.scrollWidth - innerWidth
  }));
  await page.screenshot({ path: `${SHOTS}/t6b-${role}-${key}.png` });
  note(`T6b ${role} -> ${key} (${picked})`, picked !== null && s.actives.length === 1 && s.actives[0] === expectActive && !s.sheetOpen, `actives=${JSON.stringify(s.actives)} want=[${expectActive}] sheetStillOpen=${s.sheetOpen} hOver=${s.hOverflow} errs=${errs.length}`);
  await ctx.close();
}

/* T7 no duplicate menu control on the cashier bar */
{
  const { ctx, page } = await open('cashier', 390, 844);
  await page.waitForSelector('.bottom-nav', { timeout: 12000 });
  const s = await page.evaluate(() => ({
    menuTiles: [...document.querySelectorAll('.bottom-nav .bn-item[data-bn="menu"]')].map(el => ({
      aria: el.getAttribute('aria-label'), text: el.querySelector('.bl')?.textContent.trim()
    })),
    moreTiles: [...document.querySelectorAll('.bottom-nav .bn-item[data-bn="more"]')].map(el => ({
      aria: el.getAttribute('aria-label'), text: el.querySelector('.bl')?.textContent.trim()
    })),
    order: [...document.querySelectorAll('.bottom-nav .bn-item')].map(e => e.dataset.bn)
  }));
  await page.locator('.bottom-nav .bn-item[data-bn="dashboard"]').tap().catch(() => { });
  await page.waitForTimeout(900);
  const a = await page.evaluate(() => [...document.querySelectorAll('.bottom-nav .bn-item.active')].map(e => e.dataset.bn + ':' + (e.querySelector('.bl')?.textContent.trim() || '')));
  await page.screenshot({ path: `${SHOTS}/t7-cashier-menu-tile.png` });
  note('T7 no duplicate data-bn=menu tile', s.menuTiles.length === 0 && s.moreTiles.length === 1, JSON.stringify(s));
  note('T7 cashier 4th tile is dashboard', s.order.join(',') === 'tables,kitchen,sales,dashboard,more', `order=${s.order}`);
  note('T7 dashboard tile activates alone', a.length === 1 && a[0].startsWith('dashboard'), JSON.stringify(a));
  await ctx.close();
}

/* T8 tray nesting: is in-app tray inside .app? */
{
  const { ctx, page } = await open('owner', 390, 844);
  await page.waitForSelector('.bottom-nav', { timeout: 12000 });
  await page.locator('.bottom-nav .bn-item[data-bn="more"]').tap({ timeout: 4000 }).catch(() => { });
  await page.waitForTimeout(500);
  await sheetPick(page, 'catalog');
  await page.waitForTimeout(1200);
  await page.locator('.catalog-card-grid .cfc-card, .catalog-card-grid > div').first().tap().catch(() => { });
  await page.waitForTimeout(600);
  await page.locator('.cdm-submit').first().tap().catch(() => { });
  await page.waitForTimeout(900);
  const inApp = await page.evaluate(() => {
    const t = document.querySelector('.catalog-floating-tray-bar');
    const b = document.querySelector('.bottom-nav');
    const tr = t?.getBoundingClientRect(), br = b?.getBoundingClientRect();
    return {
      exists: !!t, insideApp: !!t?.closest('.app'),
      matchesAppRule: !!document.querySelector('.app .catalog-floating-tray-bar'),
      trayBottom: tr ? Math.round(tr.bottom) : null, barTop: br ? Math.round(br.top) : null,
      gapBelow: tr ? innerHeight - Math.round(tr.bottom) : null
    };
  });
  await page.screenshot({ path: `${SHOTS}/t8-catalog-inapp-tray.png` });
  note('T8 in-app tray is inside .app (CSS fix viable)', inApp.exists && inApp.insideApp && inApp.matchesAppRule, JSON.stringify(inApp));
  note('T8 in-app tray clears bar (no overlap)', inApp.trayBottom !== null && inApp.barTop !== null && inApp.trayBottom <= inApp.barTop + 2, `trayBottom=${inApp.trayBottom} barTop=${inApp.barTop}`);
  await ctx.close();
  const s2ctx = await open(null, 390, 844, '#/catalog');
  await s2ctx.page.waitForSelector('.catalog-card-grid .cfc-card, .catalog-card-grid > div', { timeout: 12000 }).catch(() => { });
  await s2ctx.page.locator('.catalog-card-grid .cfc-card, .catalog-card-grid > div').first().tap().catch(() => { });
  await s2ctx.page.waitForTimeout(600);
  await s2ctx.page.locator('.cdm-submit').first().tap().catch(() => { });
  await s2ctx.page.waitForTimeout(900);
  const std = await s2ctx.page.evaluate(() => {
    const t = document.querySelector('.catalog-floating-tray-bar');
    return { exists: !!t, insideApp: !!t?.closest('.app'), gapBelow: t ? innerHeight - Math.round(t.getBoundingClientRect().bottom) : null };
  });
  note('T8 in-app tray is inside .app (CSS fix viable)', inApp.exists && inApp.insideApp && inApp.matchesAppRule, JSON.stringify(inApp));
  note('T8 standalone tray NOT inside .app', std.exists && !std.insideApp, JSON.stringify(std));
  note('T8 standalone tray stays edge-anchored', std.gapBelow !== null && std.gapBelow <= 20, `gapBelow=${std.gapBelow}`);
  await s2ctx.ctx.close();
}

/* T9 320px label fit analysis */
{
  const { ctx, page } = await open('owner', 320, 568);
  await page.waitForSelector('.bottom-nav', { timeout: 12000 });
  const s = await page.evaluate(() => [...document.querySelectorAll('.bottom-nav .bn-item')].map(el => {
    const l = el.querySelector('.bl');
    return { bn: el.dataset.bn, text: l.textContent.trim(), need: l.scrollWidth, box: l.clientWidth, fs: getComputedStyle(l).fontSize, clipped: l.scrollWidth > l.clientWidth + 1 };
  }));
  note('T9 320px labels fit', !s.some(x => x.clipped), JSON.stringify(s.filter(x => x.clipped)) + ' all=' + JSON.stringify(s.map(x => `${x.bn}:${x.need}/${x.box}`)));
  await ctx.close();
}
await browser.close();
console.log(`\n=== PHASE 3: ${log.filter(l => l.startsWith('FAIL')).length}/${log.length} failing ===`);
