// Release gate for the dynamic role permissions + full-width / 2px-bleed UI kit upgrade.
// Spawns its own server on a throwaway POS_DATA_DIR — never touches data/pos.db.
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-roles-'));
const dataDir = path.join(tmp, 'data');
/* A guessed 3300–3389 range sits on top of service ports: a local MySQL holding 127.0.0.1:3306 let
   the server bind 0.0.0.0 anyway, so the health probe kept answering from MySQL and the gate aborted.
   Binding port 0 asks the OS for something actually free, which is what scripts/gate.mjs does too. */
const port = await new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.on('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const free = probe.address().port;
    probe.close(() => resolve(free));
  });
});
const APP = `http://127.0.0.1:${port}/`;
const API = `http://127.0.0.1:${port}`;
const PINS = { owner: '1234', cashier: '1111', waiter: '2222' };
const LABELS = {
  members: { my: 'ဖောက်သည်များ', en: 'Customers', zh: '客户管理' },
  audit: { my: 'လုပ်ဆောင်မှုမှတ်တမ်း', en: 'Audit Log', zh: '操作日志' },
  roles: { my: 'ရာထူး ခွင့်ပြုချက်များ', en: 'Role Permissions', zh: '角色权限' }
};

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), POS_DATA_DIR: dataDir, POS_BACKUP_DIR: path.join(tmp, 'backups') },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const log = [];
const note = (title, ok, d = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${title}${d ? ' :: ' + d : ''}`;
  log.push({ line, ok });
  if (!ok) console.log(line);
};

async function waitUp() {
  for (let i = 0; i < 90; i++) {
    try { if ((await fetch(`${API}/api/health`)).ok) return; } catch {}
    await sleep(200);
  }
  throw new Error('server did not start\n' + serverLog);
}

const sessions = {};
async function loginAll() {
  for (const [role, pin] of Object.entries(PINS)) {
    const r = await fetch(`${API}/api/auth/login`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin })
    });
    sessions[role] = await r.json();
    if (!sessions[role].token) throw new Error(`login failed for ${role}`);
  }
}
const api = async (role, p, method = 'GET', body) => {
  const r = await fetch(API + p, {
    method,
    headers: { Authorization: `Bearer ${sessions[role].token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const ct = r.headers.get('content-type') || '';
  return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text() };
};

const browser = await chromium.launch();
async function newPage({ width, height, role = 'owner', lang = 'my', theme = 'light' }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const auth = sessions[role];
  await ctx.addInitScript(({ auth, lang, theme }) => {
    localStorage.setItem('pos_auth', JSON.stringify(auth));
    localStorage.setItem('pos_lang', lang);
    localStorage.setItem('pos_theme', theme);
  }, { auth, lang, theme });
  const page = await ctx.newPage();
  page.setDefaultTimeout(9000);
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('requestfailed', r => {
    if (r.url().includes('/api/events') || r.url().includes('/api/catalog/events')) return;
    errs.push('reqfail: ' + r.url().slice(0, 80));
  });
  page.on('response', r => {
    if (r.status() >= 400 && !r.url().includes('/events')) errs.push(`http ${r.status()}: ${r.url().slice(0, 80)}`);
  });
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForTimeout(400);
  return { ctx, page, errs };
}
async function sidebarKeys(page) {
  return page.evaluate(() => [...document.querySelectorAll('.sidebar .nav-btn[data-nav]')].map(b => b.dataset.nav));
}
// desktop: a row exists in the DOM only while its own group header is expanded, so open
// caps in order until this key becomes reachable. One click on a header mounts its rows,
// including the flat settings rows. In the phone drawer every group renders open already.
async function revealCap(page, key) {
  const sel = `.sidebar [data-nav="${key}"]`;
  if (await page.locator(sel).count()) return;
  const caps = page.locator('.sidebar .nav-cap-btn');
  for (let i = 0, n = await caps.count(); i < n; i++) {
    const cap = caps.nth(i);
    if (await cap.getAttribute('aria-expanded') !== 'true') {
      await cap.click();
      await page.waitForTimeout(110);
    }
    if (await page.locator(sel).count()) return;
  }
}
const capState = (page) => page.evaluate(() => [...document.querySelectorAll('.sidebar .nav-cap-btn')]
  .map((b) => ({ id: b.closest('.nav-group')?.id, expanded: b.getAttribute('aria-expanded') === 'true' })));
async function openDesktopKey(page, key) {
  await revealCap(page, key);
  const btn = page.locator(`.sidebar .nav-btn[data-nav="${key}"]`);
  await btn.first().click();
  await page.waitForTimeout(400);
}
// mobile: bottom bar → menu sheet, with the topbar hamburger as a fallback
async function openMobileKey(page, key) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(150);
  const more = page.locator('.bottom-nav .bn-item[data-bn="more"]');
  if (await more.count() && await more.isVisible()) {
    await more.click();
    await page.waitForSelector(`.ms-tile[data-ms="${key}"]`);
    await page.locator(`.ms-tile[data-ms="${key}"]`).click();
  } else {
    await page.locator('.menu-btn').click();
    await page.waitForSelector(`.sidebar [data-nav="${key}"]`);
    await page.locator(`.sidebar [data-nav="${key}"]`).first().click();
  }
  await page.waitForTimeout(450);
}
async function openKey(page, width, key) {
  if (width > 980) return openDesktopKey(page, key);
  return openMobileKey(page, key);
}
const chrome = (page) => page.evaluate(() => {
  const txt = (el) => (el?.textContent || '').trim();
  const active = document.querySelector('.sidebar .nav-btn.active .nav-label');
  return {
    h2: txt(document.querySelector('main h2')),
    ptFull: txt(document.querySelector('.pt-full')),
    label: txt(active)
  };
});

try {
  await waitUp();
  await loginAll();
  const opened = await api('owner', '/api/shifts/open', 'POST', { opening_cash: 100000 });
  note('shift opened on the throwaway db', opened.status === 200, `${opened.status}`);

  // one menu item pointing at a missing category, to prove the Order screen "Uncategorized" chip
  const probe = new DatabaseSync(path.join(dataDir, 'pos.db'));
  const seeded = probe.prepare('SELECT id FROM menu_items ORDER BY id LIMIT 1').get();
  probe.prepare('UPDATE menu_items SET category_id = 999999 WHERE id = ?').run(seeded.id);
  probe.close();

  // ---------- 1. full-width desktop shell + 2px phone bleed ----------
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800 });
    const desk = await page.evaluate(() => {
      const c = getComputedStyle(document.querySelector('.content'));
      return { max: c.maxWidth, pl: c.paddingLeft, over: document.documentElement.scrollWidth - innerWidth };
    });
    note('desktop .content is full width (max-width: none)', desk.max === 'none' && desk.over <= 0, JSON.stringify(desk));
    note('desktop console clean (shell)', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();

    const p2 = await newPage({ width: 390, height: 844 });
    const phone = await p2.page.evaluate(() => {
      const c = getComputedStyle(document.querySelector('.content'));
      return { pl: c.paddingLeft, pr: c.paddingRight, over: document.documentElement.scrollWidth - innerWidth };
    });
    note('phone .content keeps 2px side bleed', phone.pl === '2px' && phone.pr === '2px', JSON.stringify(phone));
    note('phone has zero horizontal overflow', phone.over <= 0, `over=${phone.over}`);
    note('phone console clean (shell)', p2.errs.length === 0, p2.errs.slice(0, 2).join(' ; '));
    await p2.ctx.close();
  }

  // ---------- 2. exclusive accordion sidebar (desktop) + all-open drawer (phone) ----------
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800 });
    const caps = await page.evaluate(() => [...document.querySelectorAll('.sidebar .nav-cap-btn')].map(b => ({
      title: (b.textContent || '').trim(),
      expanded: b.getAttribute('aria-expanded'),
      controls: b.getAttribute('aria-controls')
    })));
    const keysDefault = await sidebarKeys(page);
    note('all 9 groups render a toggle header', caps.length === 9, JSON.stringify(caps.map(c => c.title)));
    note('toggle headers expose aria-expanded + aria-controls',
      caps.every(c => ['true', 'false'].includes(c.expanded) && /^nav-group-/.test(c.controls || '')),
      JSON.stringify(caps.map(c => `${c.controls}=${c.expanded}`)));
    note('the brand row keeps an icon-only toggle', await page.evaluate(() => {
      const b = document.querySelector('.side-collapse');
      const r = b.getBoundingClientRect();
      return !b.textContent.trim() && !document.querySelector('.side-collapse-label') &&
        r.width <= 40 && r.height <= 40 && !!b.getAttribute('aria-label') && b.getAttribute('aria-expanded') === 'true';
    }), JSON.stringify(await page.evaluate(() => {
      const r = document.querySelector('.side-collapse').getBoundingClientRect();
      return { w: Math.round(r.width), h: Math.round(r.height) };
    })));
    note('exactly one group is open on load', caps.filter(c => c.expanded === 'true').length === 1 && caps[0].expanded === 'true',
      JSON.stringify(caps.map(c => `${c.title}:${c.expanded}`)));
    note('collapsed groups hide owner-only pages', !keysDefault.includes('reports') && !keysDefault.includes('inventory'),
      keysDefault.join(','));
    // every group in rail order, so the rail check below has a count to compare against
    const allKeys = [...keysDefault];
    for (let i = 1; i < caps.length; i++) {
      await page.locator('.sidebar .nav-cap-btn').nth(i).click();
      await page.waitForTimeout(160);
      allKeys.push(...await sidebarKeys(page));
    }
    await page.locator('#nav-group-menu_cust > .nav-cap-btn').click();
    await page.waitForTimeout(200);
    const afterMenu = await sidebarKeys(page);
    note('expanding menu_cust reveals its pages', afterMenu.includes('menu') && afterMenu.includes('members'),
      afterMenu.join(','));
    await page.locator('#nav-group-stock > .nav-cap-btn').click();
    await page.waitForTimeout(200);
    const afterStock = await sidebarKeys(page);
    const stockState = await capState(page);
    note('opening stock closes menu_cust (exclusive)',
      stockState.filter(s => s.expanded).length === 1 &&
      stockState.find(s => s.id === 'nav-group-stock')?.expanded === true &&
      stockState.find(s => s.id === 'nav-group-menu_cust')?.expanded === false &&
      !afterStock.includes('menu') && afterStock.includes('inventory') && afterStock.includes('stock-moves'),
      JSON.stringify(stockState.map(s => `${s.id}:${s.expanded}`)) + ' keys=' + afterStock.join(','));
    await page.locator('#nav-group-stock > .nav-cap-btn').click();
    await page.waitForTimeout(200);
    const closedState = await capState(page);
    note('clicking the open header closes it and leaves no rows',
      closedState.every(s => !s.expanded) && (await sidebarKeys(page)).length === 0,
      JSON.stringify(closedState.map(s => `${s.id}:${s.expanded}`)));
    await page.locator('#nav-group-reports > .nav-cap-btn').click();
    await page.waitForTimeout(200);
    await page.locator('.sidebar .nav-btn[data-nav="reports"]').click();
    await page.waitForTimeout(600);
    const navState = await capState(page);
    const fit = await page.evaluate(() => {
      const n = document.querySelector('#sidebar-nav');
      return { sh: n.scrollHeight, ch: n.clientHeight, over: document.documentElement.scrollWidth - innerWidth };
    });
    note('navigation keeps the active group open and one only',
      navState.filter(s => s.expanded).length === 1 && navState.find(s => s.id === 'nav-group-reports')?.expanded === true &&
      await page.locator('.sidebar .nav-btn[data-nav="reports"].active').count() === 1,
      JSON.stringify(navState.map(s => `${s.id}:${s.expanded}`)));
    note('the open finance group fits 1280×800 without scrolling', fit.sh <= fit.ch + 1 && fit.over <= 0, JSON.stringify(fit));
    await page.locator('#nav-group-system_shop > .nav-cap-btn').click();
    await page.waitForTimeout(250);
    const shopRows = await page.locator('#nav-group-system_shop .nav-btn[data-nav]').count();
    const nested = await page.locator('.sidebar .nav-sub-btn').count();
    const sysFit = await page.evaluate(() => {
      const n = document.querySelector('#sidebar-nav');
      return { sh: n.scrollHeight, ch: n.clientHeight, over: document.documentElement.scrollWidth - innerWidth };
    });
    note('one click on shop settings mounts all five rows flat',
      shopRows === 5 && nested === 0, `rows=${shopRows} nested=${nested}`);
    note('the five-row system group fits 1280×800 without scrolling',
      sysFit.sh <= sysFit.ch + 1 && sysFit.over <= 0, JSON.stringify(sysFit));
    await page.locator('#nav-group-system_master > .nav-cap-btn').click();
    await page.waitForTimeout(250);
    const masterState = await capState(page);
    const masterRows = await page.locator('#nav-group-system_master .nav-btn[data-nav]').count();
    note('opening master data folds shop settings and shows four rows',
      masterRows === 4 &&
      masterState.find(s => s.id === 'nav-group-system_master')?.expanded === true &&
      masterState.find(s => s.id === 'nav-group-system_shop')?.expanded === false,
      JSON.stringify(masterState.map(s => `${s.id}:${s.expanded}`)));
    await page.locator('#nav-group-reports > .nav-cap-btn').click();
    await page.waitForTimeout(250);
    const stored = await page.evaluate(() => ({
      group: localStorage.getItem('pos_nav_group'), legacy: localStorage.getItem('pos_nav_groups')
    }));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.app');
    await page.waitForTimeout(600);
    const afterReload = await capState(page);
    note('open group persists as pos_nav_group and the legacy map is gone',
      stored.group === 'reports' && stored.legacy === null, JSON.stringify(stored));
    note('reload reopens the group owning the landing page',
      afterReload.filter(s => s.expanded).length === 1 && afterReload[0].id === 'nav-group-work' &&
      (await sidebarKeys(page)).includes('tables'),
      JSON.stringify(afterReload.map(s => `${s.id}:${s.expanded}`)));
    await page.locator('.side-collapse').click();
    await page.waitForTimeout(450);
    const rail = await page.evaluate(() => {
      const tog = document.querySelector('.side-collapse').getBoundingClientRect();
      const first = document.querySelector('#sidebar-nav .nav-btn').getBoundingClientRect();
      const mark = document.querySelector('.brand-mark').getBoundingClientRect();
      const side = document.querySelector('.sidebar').getBoundingClientRect();
      return {
        collapsed: document.querySelector('.app').classList.contains('side-collapsed'),
        caps: [...document.querySelectorAll('.sidebar .nav-cap-btn')].filter(b => b.offsetParent !== null).length,
        icons: document.querySelectorAll('.sidebar .nav-btn[data-nav]').length,
        gap: Math.round(first.top - tog.bottom),
        markVisible: document.querySelector('.brand-mark').offsetParent !== null,
        markInside: mark.left >= side.left - 1 && mark.right <= side.right + 1,
        over: document.documentElement.scrollWidth - innerWidth
      };
    });
    note('collapsed rail keeps every icon, the logo, and no overlap',
      rail.collapsed && rail.caps === 0 && rail.icons === allKeys.length && rail.gap >= 2 &&
      rail.markVisible && rail.markInside && rail.over <= 0, JSON.stringify({ ...rail, want: allKeys.length }));
    await page.locator('.sidebar .nav-btn[data-nav="suppliers"]').click();
    await page.waitForTimeout(600);
    note('rail icons still navigate', await page.locator('.sidebar .nav-btn.active').getAttribute('data-nav') === 'suppliers',
      await page.locator('main h2').first().innerText().catch(() => 'none'));
    await page.locator('.side-collapse').click();
    await page.waitForTimeout(400);
    const backState = await capState(page);
    note('expanding the rail restores one accordion group for the route',
      backState.filter(s => s.expanded).length === 1 &&
      !backState.some(s => s.expanded && s.id !== 'nav-group-purchasing') &&
      await page.locator('.sidebar .nav-btn[data-nav="suppliers"].active').count() === 1,
      JSON.stringify(backState.map(s => `${s.id}:${s.expanded}`)));

    // the phone drawer is the deliberate exception: all groups open, one fold at a time
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    await page.locator('.menu-btn').click();
    await page.waitForTimeout(500);
    const drawerKeys = await sidebarKeys(page);
    const drawerCaps = await capState(page);
    const drawerBox = await page.evaluate(() => {
      const caps = [...document.querySelectorAll('.sidebar .nav-cap-btn')];
      const nav = document.querySelector('#sidebar-nav');
      return {
        minH: Math.min(...caps.map((c) => Math.round(c.getBoundingClientRect().height))),
        current: caps.filter((c) => c.closest('.nav-group').classList.contains('is-current')).length,
        over: document.documentElement.scrollWidth - innerWidth,
        canScroll: nav.scrollHeight > nav.clientHeight + 1,
        topRow: Math.round(document.querySelector('#sidebar-nav').getBoundingClientRect().top),
        brand: Math.round(document.querySelector('.brand').getBoundingClientRect().height),
      };
    });
    note('phone drawer opens all 9 groups at once',
      drawerCaps.length === 9 && drawerCaps.every((c) => c.expanded) &&
      JSON.stringify(drawerKeys) === JSON.stringify(allKeys),
      JSON.stringify(drawerCaps.map((c) => `${c.id}:${c.expanded}`)) + ' keys=' + drawerKeys.join(','));
    note('phone drawer shows owner-only pages without a tap',
      drawerKeys.includes('reports') && drawerKeys.includes('inventory') && drawerKeys.includes('settings'),
      drawerKeys.join(','));
    note('phone drawer plates only the group owning the route',
      drawerBox.current === 1 && drawerBox.brand >= 44, JSON.stringify(drawerBox));
    note('phone drawer caps stay 40px+ with no horizontal bleed',
      drawerBox.minH >= 40 && drawerBox.over <= 0, JSON.stringify(drawerBox));
    await page.locator('#nav-group-stock > .nav-cap-btn').click();
    await page.waitForTimeout(280);
    const foldedCaps = await capState(page);
    const foldedKeys = await sidebarKeys(page);
    note('folding a phone group closes only that group',
      foldedCaps.filter((c) => c.expanded).length === 8 &&
      foldedCaps.find((c) => c.id === 'nav-group-stock')?.expanded === false &&
      !foldedKeys.includes('inventory') && foldedKeys.includes('reports'),
      JSON.stringify(foldedCaps.map((c) => `${c.id}:${c.expanded}`)) + ' keys=' + foldedKeys.length);
    await page.locator('#nav-group-stock > .nav-cap-btn').click();
    await page.waitForTimeout(280);
    note('re-tapping a phone header reopens just that group',
      (await capState(page)).every((c) => c.expanded) && (await sidebarKeys(page)).includes('inventory'),
      JSON.stringify((await capState(page)).map((c) => `${c.id}:${c.expanded}`)));
    await page.locator('#nav-group-reports > .nav-cap-btn').click();
    await page.waitForTimeout(250);
    await page.locator('.sidebar .nav-btn[data-nav="dashboard"]').click();
    await page.waitForTimeout(700);
    await page.locator('.menu-btn').click();
    await page.waitForTimeout(500);
    const drawerReopen = await capState(page);
    const reopenKeys = await sidebarKeys(page);
    note('phone drawer reopens with every group expanded',
      drawerReopen.length === 9 && drawerReopen.every((c) => c.expanded) &&
      JSON.stringify(reopenKeys) === JSON.stringify(allKeys) && reopenKeys.includes('reports'),
      JSON.stringify(drawerReopen.map((c) => `${c.id}:${c.expanded}`)) + ' keys=' + reopenKeys.length);
    // nine caps must still be reachable on a short landscape phone (800×393)
    await page.setViewportSize({ width: 800, height: 393 });
    await page.waitForTimeout(400);
    if (!(await page.evaluate(() => document.querySelector('.app').classList.contains('nav-open')))) {
      await page.locator('.menu-btn').click();
      await page.waitForTimeout(450);
    }
    const landscape = await page.evaluate(() => {
      const caps = [...document.querySelectorAll('.sidebar .nav-cap-btn')].filter(b => b.offsetParent !== null);
      const nav = document.querySelector('#sidebar-nav');
      const rows = [...document.querySelectorAll('.sidebar .nav-btn')].map(b => Math.round(b.getBoundingClientRect().height));
      return {
        caps: caps.length,
        minCap: Math.min(...caps.map(b => Math.round(b.getBoundingClientRect().height))),
        minRow: Math.min(...rows),
        firstTop: Math.round(caps[0]?.getBoundingClientRect().top ?? -1),
        canScroll: nav.scrollHeight > nav.clientHeight,
        over: document.documentElement.scrollWidth - innerWidth
      };
    });
    note('landscape phone drawer keeps nine 40px caps reachable',
      landscape.caps === 9 && landscape.minCap >= 40 && landscape.minRow >= 40 &&
      landscape.firstTop >= 0 && landscape.firstTop < 393 && landscape.canScroll && landscape.over <= 0,
      JSON.stringify(landscape));
    // drawers fold in memory only; the persisted single key still follows the route
    note('phone folds never clobber pos_nav_group',
      await page.evaluate(() => localStorage.getItem('pos_nav_group')) === 'work',
      await page.evaluate(() => localStorage.getItem('pos_nav_group')));
    note('console clean (collapsible sidebar)', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();
  }

  // ---------- 3. renamed nav labels in all three languages ----------
  for (const lang of ['my', 'en', 'zh']) {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, lang });
    for (const [key, byLang] of Object.entries(LABELS)) {
      if (key === 'roles') continue;
      await openDesktopKey(page, key);
      const c = await chrome(page);
      const want = byLang[lang];
      note(`${lang} sidebar+h2+topbar for ${key}`, c.label === want && c.h2 === want && c.ptFull === want,
        JSON.stringify({ want, ...c }));
    }
    note(`${lang} console clean (labels)`, errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();
  }

  // ---------- 4. Role Permissions screen across viewports / themes / languages ----------
  for (const vp of [{ name: 'desktop', width: 1280, height: 800 }, { name: 'tablet', width: 768, height: 1024 }, { name: 'phone', width: 390, height: 844 }]) {
    for (const theme of ['light', 'dark']) {
      for (const lang of ['my', 'en', 'zh']) {
        const { ctx, page, errs } = await newPage({ ...vp, lang, theme });
        await openKey(page, vp.width, 'settings-roles');
        await page.waitForTimeout(500);
        const s = await page.evaluate(() => ({
          h2: (document.querySelector('main h2')?.textContent || '').trim(),
          ptFull: (document.querySelector('.pt-full')?.textContent || '').trim(),
          toggles: document.querySelectorAll('.perm-toggle').length,
          cards: document.querySelectorAll('.role-mcard').length,
          desktopShown: !!document.querySelector('.roles-desktop') && getComputedStyle(document.querySelector('.roles-desktop')).display !== 'none',
          mobileShown: !!document.querySelector('.roles-mobile') && getComputedStyle(document.querySelector('.roles-mobile')).display !== 'none',
          over: document.documentElement.scrollWidth - innerWidth,
          len: (document.querySelector('main')?.innerText || '').trim().length
        }));
        const want = LABELS.roles[lang];
        const checks = [];
        if (s.h2 !== want || s.ptFull !== want) checks.push(`h2="${s.h2}" pt="${s.ptFull}" want="${want}"`);
        if (s.over > 0) checks.push(`overflow ${s.over}px`);
        if (s.len < 120) checks.push(`short/blank len=${s.len}`);
        if (vp.name === 'phone') {
          if (!s.mobileShown || s.desktopShown) checks.push('mobile cards/desktop table swapped');
          if (s.cards !== 15) checks.push(`cards=${s.cards}`);
        } else {
          if (!s.desktopShown) checks.push('desktop matrix hidden');
          if (s.toggles !== 60) checks.push(`toggles=${s.toggles}`);
        }
        if (errs.length) checks.push(errs.slice(0, 2).join(' ; '));
        note(`roles ${vp.name}/${theme}/${lang}`, checks.length === 0, checks.join(' | '));
        await ctx.close();
      }
    }
  }

  // ---------- 5. grant → save → cashier reaches the page → reset ----------
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800 });
    await openDesktopKey(page, 'settings-roles');
    await page.locator('.roles-tab:has-text("ကောင်တာ")').click();
    const reportsRow = page.locator('main table tbody tr').filter({ hasText: 'အစီရင်ခံစာ' }).first();
    const toggle = reportsRow.locator('.perm-toggle.tone-blue').first();
    await toggle.click();
    await page.waitForTimeout(200);
    note('unsaved banner appears after a toggle', await page.locator('.roles-sticky').count() === 1);
    await page.locator('.roles-sticky .btn-add').click();
    await page.waitForTimeout(700);
    note('save posts role permissions without errors', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.app');
    await page.waitForTimeout(500);
    await openDesktopKey(page, 'settings-roles');
    const stillOn = await page.locator('main table tbody tr').filter({ hasText: 'အစီရင်ခံစာ' })
      .first().locator('.perm-toggle.tone-blue').first().getAttribute('aria-checked');
    note('grant survives reload', stillOn === 'true', `aria-checked=${stillOn}`);
    await ctx.close();

    const granted = await api('cashier', '/api/reports/summary');
    note('granted cashier /api/reports/summary 200', granted.status === 200, `${granted.status}`);

    const cCtx = await newPage({ width: 1280, height: 800, role: 'cashier' });
    await revealCap(cCtx.page, 'reports');   // books is collapsed by default in the accordion
    const cashKeys = await sidebarKeys(cCtx.page);
    note('granted cashier sees Reports in the sidebar', cashKeys.includes('reports'), cashKeys.join(','));
    await openDesktopKey(cCtx.page, 'reports');
    const cashChrome = await chrome(cCtx.page);
    const cashLen = await cCtx.page.evaluate(() => (document.querySelector('main')?.innerText || '').trim().length);
    note('granted cashier opens Reports (no bounce)', cashChrome.ptFull === 'အစီရင်ခံစာ' && cashChrome.label === 'အစီရင်ခံစာ',
      JSON.stringify({ ...cashChrome, len: cashLen }));
    note('granted cashier Reports has content', cashLen > 120, `len=${cashLen}`);
    note('granted cashier console clean', cCtx.errs.length === 0, cCtx.errs.slice(0, 3).join(' ; '));
    await cCtx.ctx.close();

    // settings.view must not expose owner-only screens
    const rp = await api('owner', '/api/role-permissions');
    const perms = rp.data.permissions;
    perms.cashier.settings = { view: true, add: false, edit: false, delete: false };
    await api('owner', '/api/role-permissions', 'PUT', { permissions: perms });
    const sCtx = await newPage({ width: 1280, height: 800, role: 'cashier' });
    await openDesktopKey(sCtx.page, 'settings');
    const shopRows = await sCtx.page.evaluate(() => [...document.querySelectorAll('#nav-group-system_shop .nav-btn[data-nav]')].map(b => b.dataset.nav));
    note('cashier with settings.view sees the granted row but not owner-only settings pages',
      shopRows.includes('settings') && !shopRows.includes('settings-roles') && !shopRows.includes('settings-staff'), shopRows.join(','));
    note('cashier shop-settings group console clean', sCtx.errs.length === 0, sCtx.errs.slice(0, 2).join(' ; '));
    await sCtx.ctx.close();

    // reset defaults from the screen
    const rCtx = await newPage({ width: 1280, height: 800 });
    await openDesktopKey(rCtx.page, 'settings-roles');
    await rCtx.page.locator('button:has-text("မူလအတိုင်း")').first().click();
    await rCtx.page.waitForSelector('.modal, .confirm');
    await rCtx.page.locator('.modal .btn.danger, .confirm .btn.danger').first().click();
    await rCtx.page.waitForTimeout(800);
    const resetOff = await rCtx.page.locator('main table tbody tr').filter({ hasText: 'အစီရင်ခံစာ' })
      .first().locator('.perm-toggle.tone-blue').first().getAttribute('aria-checked');
    note('Reset Defaults clears the grant in the UI', resetOff === 'false', `aria-checked=${resetOff}`);
    await rCtx.ctx.close();
    const afterReset = await api('cashier', '/api/reports/summary');
    note('cashier back to 403 after reset', afterReset.status === 403, `${afterReset.status}`);
  }

  // ---------- 6. Trusted Cashier preset ----------
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800 });
    await openDesktopKey(page, 'settings-roles');
    await page.locator('button:has-text("စိတ်ချရသော ကောင်တာ")').click();
    await page.waitForTimeout(300);
    const on = async (rowText, tone) => page.locator('main table tbody tr').filter({ hasText: rowText })
      .first().locator(`.perm-toggle.tone-${tone}`).first().getAttribute('aria-checked');
    note('preset grants cashier reports.view', await on('အစီရင်ခံစာ', 'blue') === 'true');
    note('preset grants cashier analytics.view', await on('နှိုင်းယှဉ် & ခွဲခြမ်းစိတ်ဖြာ', 'blue') === 'true');
    note('preset keeps cashier audit revoked', await on('လုပ်ဆောင်မှုမှတ်တမ်း', 'blue') === 'false');
    await page.locator('.roles-sticky .btn-add').click();
    await page.waitForTimeout(600);
    note('preset saves without errors', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();
    const p2 = await newPage({ width: 390, height: 844, role: 'cashier' });
    await p2.page.locator('.bottom-nav .bn-item[data-bn="more"]').click();
    await p2.page.waitForSelector('.ms-tile[data-ms]');
    const tiles = await p2.page.evaluate(() => [...document.querySelectorAll('.ms-tile[data-ms]')].map(b => b.dataset.ms));
    note('preset cashier gets Reports on mobile sheet', tiles.includes('reports'), tiles.join(','));
    note('preset cashier mobile sheet hides settings', !tiles.includes('settings'), tiles.join(','));
    await p2.ctx.close();
    await api('owner', '/api/role-permissions/reset', 'POST');
  }

  // ---------- 7. regressions: audit columns + uncategorized chip ----------
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800 });
    await openDesktopKey(page, 'audit');
    const cols = await page.evaluate(() => {
      const ths = [...document.querySelectorAll('main .table-wrap thead th')];
      return ths.map(th => ({ text: (th.textContent || '').trim(), clipped: th.scrollWidth > th.clientWidth + 1 }));
    });
    const clipped = cols.filter(c => c.clipped).map(c => c.text);
    note('AuditLog headers not clipped at 1280', clipped.length === 0, clipped.join(','));
    const cells = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('main .table-wrap tbody tr')].slice(0, 25);
      return rows.reduce((n, tr) => n + [...tr.querySelectorAll('td')].filter(td => td.scrollWidth > td.clientWidth + 1).length, 0);
    });
    note('AuditLog cells not clipped at 1280', cells === 0, `clipped=${cells}`);
    note('AuditLog console clean', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();

    for (const lang of ['my', 'en', 'zh']) {
      const p = await newPage({ width: 390, height: 844, role: 'cashier', lang });
      await p.page.evaluate(() => window.scrollTo(0, 0));
      await p.page.waitForTimeout(200);
      // phones fold the POS actions into the ··· More sheet, so reach them through it
      const created = await p.page.evaluate(async () => {
        const re = /ပါဆယ်|Takeaway|外带/;
        const find = (root) => [...root.querySelectorAll('button')].find((b) => re.test(b.textContent || ''));
        let btn = find(document.querySelector('main'));
        if (!btn) {
          const more = document.querySelector('.data-toolbar.qbar .dchip[data-tone="more"]');
          if (!more) return false;
          more.click();
          await new Promise((r) => setTimeout(r, 350));
          btn = find(document.querySelector('.dsheet-overlay'));
        }
        if (!btn) return false;
        btn.click();
        return true;
      });
      await p.page.waitForTimeout(900);
      const want = { my: 'အမျိုးအစားမသတ်မှတ်', en: 'Uncategorized', zh: '未分类' }[lang];
      const chips = await p.page.evaluate(() => [...document.querySelectorAll('.pos-chip')].map(c => (c.textContent || '').trim()));
      note(`${lang} order shows Uncategorized chip`, created && chips.some(c => c.includes(want)),
        `created=${created} chips=${chips.slice(0, 6).join('|')}`);
      const before = await p.page.evaluate(() => document.querySelectorAll('.item-card').length);
      await p.page.evaluate((text) => {
        const c = [...document.querySelectorAll('.pos-chip')].find(x => (x.textContent || '').includes(text));
        c?.click();
      }, want);
      await p.page.waitForTimeout(400);
      const after = await p.page.evaluate(() => ({
        pressed: [...document.querySelectorAll('.pos-chip[aria-pressed="true"]')].map(c => (c.textContent || '').trim()).join('|'),
        shown: document.querySelectorAll('.item-card').length,
        over: document.documentElement.scrollWidth - innerWidth
      }));
      note(`${lang} Uncategorized filter applies cleanly`,
        after.pressed.includes(want) && after.over <= 0 && after.shown >= 1 && after.shown <= before,
        JSON.stringify({ before, ...after }));
      note(`${lang} order console clean`, p.errs.length === 0, p.errs.slice(0, 3).join(' ; '));
      await p.ctx.close();
    }
  }

  // ---------- 8. waiter surface stays minimal ----------
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, role: 'waiter' });
    const keys = await sidebarKeys(page);
    note('waiter sidebar unchanged (tables + kitchen)', JSON.stringify(keys) === JSON.stringify(['tables', 'kitchen']), keys.join(','));
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.locator('.bottom-nav .bn-item[data-bn="more"]').click();
    await page.waitForSelector('.ms-tile[data-ms]');
    const tiles = await page.evaluate(() => [...document.querySelectorAll('.ms-tile[data-ms]')].map(b => b.dataset.ms));
    note('waiter menu sheet has no settings/reports/roles', tiles.length > 0 && !tiles.some(t => t.startsWith('settings') || t === 'reports' || t === 'audit'), tiles.join(','));
    note('waiter console clean', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();
  }

  // ---------- 9. live-check polish: currency, audit width, label clipping, roles head ----------
  {
    const probe = new DatabaseSync(path.join(dataDir, 'pos.db'));
    const seedAudit = probe.prepare(`INSERT INTO audit_logs
      (action, order_no, table_name, item_name, qty, amount, reason, staff_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'ဆိုင်ရှင်', datetime('now','localtime'))`);
    seedAudit.run('payment_void', 'T12-20261218-0147', 'VIP အခန်း ၀၂ (ကြိုတင်မှာ)',
      'ကြက်သားဟင်း Extra Large Family Combo Platter supersplitpartialrefundreconciliation', 3, 12345678,
      'Payment voided supersplitpartialrefundreconciliation across counter shift audit trail');
    seedAudit.run('discount_apply', 'T1-20261218-0031', 'Table 12', 'မြန်မာထမင်းကြော်', 1, 9500,
      'Happy hour promotion applied');
    probe.prepare("UPDATE categories SET name='ဝက်အမျိုးအစားကြက်သားဟင်းပွဲ' WHERE id=(SELECT MIN(id) FROM categories)").run();
    probe.close();

    const auditProbe = () => {
      const wrap = document.querySelector('main .table-wrap');
      const tbl = wrap.querySelector('table');
      const cells = [...tbl.querySelector('tbody tr').children];
      const time = cells[0].getBoundingClientRect();
      const act = cells[1].getBoundingClientRect();
      return {
        overflow: tbl.scrollWidth - wrap.clientWidth,
        canScroll: wrap.scrollWidth > wrap.clientWidth,
        overlap: time.right > act.left,
        rowOverflow: [...tbl.querySelectorAll('.audit-item-row')].filter(r => r.scrollWidth > r.clientWidth + 1).length
      };
    };
    for (const theme of ['light', 'dark']) {
      const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme });
      await openDesktopKey(page, 'audit');
      const a = await page.evaluate(auditProbe);
      note(`${theme} audit fits 1280 with no horizontal scrollbar`, a.overflow <= 0 && a.canScroll === false, JSON.stringify(a));
      note(`${theme} audit time/actions never overlap`, a.overlap === false, JSON.stringify(a));
      note(`${theme} audit item qty never pushed out`, a.rowOverflow === 0, JSON.stringify(a));
      note(`${theme} audit console clean`, errs.length === 0, errs.slice(0, 2).join(' ; '));
      await page.setViewportSize({ width: 390, height: 844 });
      await page.waitForTimeout(300);
      const m = await page.evaluate(auditProbe);
      note(`${theme} audit still scrolls inside .table-wrap on phone`, m.canScroll === true, JSON.stringify(m));
      await ctx.close();
    }
  }

  // currency label must follow the language click in the same render, not the next one
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800 });
    await openDesktopKey(page, 'tables');
    await page.locator('.table-card').first().click();
    await page.waitForTimeout(900);
    const read = () => page.evaluate(() => [...document.querySelectorAll('.item-price')].slice(0, 3).map(e => e.textContent.trim()));
    const seen = [];
    for (let i = 0; i < 3; i++) {
      await page.locator('.lang-toggle-btn').first().click();
      await page.waitForTimeout(60);
      seen.push(await read());
    }
    note('currency turns Ks right after the EN click', /^[\d,]+ Ks$/.test(seen[0][0] || ''), (seen[0] || []).join('|'));
    note('currency turns 缅币 right after the ZH click', (seen[1][0] || '').endsWith('缅币'), (seen[1] || []).join('|'));
    note('currency turns ကျပ် right after the MY click', (seen[2][0] || '').endsWith('ကျပ်'), (seen[2] || []).join('|'));
    note('currency cycle never repeats a label', new Set(seen.map(s => s.join('|'))).size === 3, seen.map(s => s[0]).join(' -> '));
    note('order currency console clean', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();
  }

  // Burmese dish category, page-size label, roles header row + neutral off switches
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800 });
    await openDesktopKey(page, 'menu');
    const meta = await page.evaluate(() => {
      const rows = [...document.querySelectorAll('.dish-meta-row')];
      const cs = rows[0] ? getComputedStyle(rows[0]) : null;
      return {
        n: rows.length,
        clipped: rows.filter(r => r.scrollHeight > r.clientHeight + 1).length,
        ratio: cs ? Math.round((parseFloat(cs.lineHeight) / parseFloat(cs.fontSize)) * 100) / 100 : 0
      };
    });
    note('menu category row never clips Burmese stacks', meta.n > 0 && meta.clipped === 0 && meta.ratio >= 1.6, JSON.stringify(meta));
    for (const key of ['inventory', 'audit']) {
      await openDesktopKey(page, key);
      const pg = await page.evaluate(() => {
        const sp = document.querySelector('.page-size-selector span');
        if (!sp) return null;
        return { ws: getComputedStyle(sp).whiteSpace, h: Math.round(sp.getBoundingClientRect().height) };
      });
      note(`${key} page-size label stays on one line`, !!pg && pg.ws === 'nowrap' && pg.h <= 24, JSON.stringify(pg));
    }
    await ctx.close();

    for (const theme of ['light', 'dark']) {
      const r = await newPage({ width: 1280, height: 800, theme });
      await openDesktopKey(r.page, 'settings-roles');
      const head = await r.page.evaluate(() => {
        const chan = (c) => {
          const cv = document.createElement('canvas').getContext('2d');
          cv.fillStyle = c;
          const s = cv.fillStyle;
          if (s.startsWith('#')) return [1, 3, 5].map(i => parseInt(s.slice(i, i + 2), 16));
          const n = (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);
          return s.startsWith('color(srgb') ? n.map(v => Math.round(v * 255)) : n;
        };
        const chroma = (c) => { const k = chan(c); return k.length === 3 ? Math.max(...k) - Math.min(...k) : 999; };
        const bar = document.querySelector('.data-toolbar.qbar').getBoundingClientRect();
        const barMid = (bar.top + bar.bottom) / 2;
        const btns = [...document.querySelectorAll('.data-toolbar.qbar .btn')].map(b => b.getBoundingClientRect());
        const off = [...document.querySelectorAll('.perm-toggle:not(.on)')].map(el => chroma(getComputedStyle(el).backgroundColor));
        return {
          n: btns.length,
          sameRow: btns.length === 3 && btns.every(b => Math.abs(b.y - btns[0].y) <= 2),
          oneLine: btns.length === 3 && btns.every(b => Math.abs((b.top + b.bottom) / 2 - barMid) <= 2),
          offN: off.length,
          offMax: off.length ? Math.max(...off) : 999
        };
      });
      note(`${theme} roles toolbar actions stay centered on one row at 1280`, head.sameRow && head.oneLine, JSON.stringify(head));
      note(`${theme} roles off switches read neutral slate`, head.offN > 0 && head.offMax <= 32, JSON.stringify(head));
      note(`${theme} roles console clean`, r.errs.length === 0, r.errs.slice(0, 2).join(' ; '));
      await r.ctx.close();
    }
  }

  const bad = log.filter(l => !l.ok).length;
  console.log(`\n=== ROLES VERIFY: ${bad}/${log.length} failing ===`);
  process.exitCode = bad ? 1 : 0;
} catch (e) {
  console.error('ROLES VERIFY ABORT:', e && e.message, '\n', serverLog.slice(-2500));
  process.exitCode = 1;
} finally {
  await browser.close().catch(() => {});
  server.kill('SIGTERM');
  await sleep(700);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}
