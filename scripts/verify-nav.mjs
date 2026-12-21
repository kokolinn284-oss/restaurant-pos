import { chromium } from 'playwright';

const APP = process.env.NAV_APP || 'http://127.0.0.1:3000/';
const API = process.env.NAV_API || 'http://127.0.0.1:3000';
const PINS = { owner: '1234', cashier: '1111', waiter: '2222' };
const NEW_KEYS = [
  'stock-moves', 'reorder', 'expiring', 'shifts', 'credits', 'promotions', 'menu-categories',
  'purchase-history', 'alcohol', 'product-categories', 'product-units',
  'settings-tables', 'settings-staff', 'settings-printer', 'settings-roles'
];
// sidebar rail order: the nine settings rows are flat now, so they are part of the rail
const OWNER_KEYS = [
  'tables', 'dashboard', 'kitchen', 'catalog',
  'menu', 'menu-categories', 'promotions', 'members', 'credits',
  'inventory', 'stock-moves', 'reorder', 'expiring',
  'purchasing', 'purchase-history', 'suppliers',
  'sales', 'shifts', 'expenses',
  'reports', 'compare', 'costs', 'alcohol',
  'performance', 'analytics', 'audit',
  'settings', 'settings-tables', 'settings-staff', 'settings-roles', 'settings-printer',
  'product-categories', 'product-units', 'expensecats', 'payments'
];
// Dynamic Role Permissions: these modules are owner-only until granted on the Role Permissions screen
const OWNER_ONLY_KEYS = ['reports', 'compare', 'costs', 'performance', 'alcohol', 'analytics', 'audit',
  'settings', 'settings-tables', 'settings-staff', 'settings-roles', 'settings-printer',
  'product-categories', 'product-units', 'expensecats', 'payments'];
const CASHIER_KEYS = OWNER_KEYS.filter(k => !OWNER_ONLY_KEYS.includes(k));
const WAITER_KEYS = ['tables', 'kitchen'];
const SETTINGS_EXTRA = ['settings-tables', 'settings-staff', 'settings-roles', 'settings-printer',
  'expensecats', 'payments', 'product-categories', 'product-units'];
const viewports = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 }
];
const log = [];
const note = (t, ok, d = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${t}${d ? ' :: ' + d : ''}`;
  log.push({ line, ok });
  if (!ok) console.log(line);
};

const sessions = {};
for (const [role, pin] of Object.entries(PINS)) {
  const r = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin })
  });
  sessions[role] = await r.json();
}
const owner = sessions.owner;
const api = async (path, method = 'GET', body) => {
  const r = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${owner.token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const ct = r.headers.get('content-type') || '';
  return ct.includes('json') ? r.json() : r.text();
};

// a fresh temp DB has no shift; open one so the Shifts page renders the live formula
await api('/api/shifts/open', 'POST', { opening_cash: 100000 }).catch(() => {});
const curShift = await api('/api/shifts/current');
const apiCats = await api('/api/categories');
const apiPromos = await api('/api/promotions');
const apiCredits = await api('/api/credits');
const apiReorder = await api('/api/inventory/suggestions?days=7');
const apiExpiring = await api('/api/analytics/expiring?days=30&limit=200');
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };
const movesFrom = daysAgo(6);
const movesTo = ymd(new Date());
const apiMoves = await api(`/api/stock-moves?from=${movesFrom}&to=${movesTo}&limit=25&offset=0`);
const apiReceiptsRes = await api('/api/goods-receipts');
const apiReceipts = apiReceiptsRes?.receipts || [];
const apiProdCats = await api('/api/product-categories');
const apiProdUnits = await api('/api/product-units');

const browser = await chromium.launch();
const MY_RE = /[\u1000-\u109F\uAA60-\uAA7F]/;

async function newPage({ width, height, role = 'owner', lang = 'my', theme = 'light' }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const auth = sessions[role];
  await ctx.addInitScript(({ auth, lang, theme }) => {
    localStorage.setItem('pos_auth', JSON.stringify(auth));
    localStorage.setItem('pos_lang', lang);
    localStorage.setItem('pos_theme', theme);
    // sidebar groups are an exclusive accordion — one open key, and gotoKey opens the rest on demand
    localStorage.setItem('pos_nav_group', 'work');
  }, { auth, lang, theme });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  page.on('requestfailed', r => {
    const u = r.url();
    if (u.includes('/api/events') || u.includes('/api/catalog/events')) return;
    errs.push('reqfail: ' + u.slice(0, 80) + ' ' + (r.failure()?.errorText || ''));
  });
  page.on('response', r => { if (r.status() >= 400 && !r.url().includes('/events')) errs.push(`http ${r.status()}: ${r.url().slice(0, 80)}`); });
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForTimeout(350);
  return { ctx, page, errs };
}

// Desktop groups form an exclusive accordion, so a page is only in the DOM once its own
// group header has been expanded. One click on a group header mounts its rows directly —
// settings links are flat rows now, there is no intermediate flyout. The phone drawer
// already renders every group open, so this is a no-op there.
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

async function gotoKey(page, key, width) {
  if (width > 980) {
    await revealCap(page, key);
    await page.locator(`.sidebar .nav-btn[data-nav="${key}"]`).first().click();
  } else {
    const more = page.locator('.bottom-nav .bn-item[data-bn="more"]');
    if (await more.count() && await more.isVisible()) {
      await more.click();
      await page.waitForSelector(`.ms-tile[data-ms="${key}"]`);
      await page.locator(`.ms-tile[data-ms="${key}"]`).click();
    } else {
      await page.locator('.menu-btn').click();
      await revealCap(page, key);
      await page.locator(`.sidebar .nav-btn[data-nav="${key}"]`).click();
    }
  }
  await page.waitForTimeout(450);
}

async function snapshot(page) {
  return page.evaluate(() => {
    const txt = (el) => (el?.textContent || '').trim();
    const h2 = document.querySelector('main h2');
    const active = document.querySelector('.sidebar .nav-btn.active');
    const ptFull = txt(document.querySelector('.pt-full'));
    const label = txt(active?.querySelector('.nav-label') || active);
    return {
      h2: txt(h2),
      label,
      ptFull,
      // sidebar group titles are the only chrome text outside the active row
      caps: [...document.querySelectorAll('.sidebar .nav-cap-btn')].map(b => txt(b.querySelector('span'))),
      panelHeads: [...document.querySelectorAll('main .panel-head h3')].map(e => txt(e)),
      over: document.documentElement.scrollWidth - innerWidth,
      len: (document.querySelector('main')?.innerText || '').trim().length,
      empty: !!document.querySelector('main .empty'),
      theme: document.documentElement.dataset.theme || ''
    };
  });
}

// ---------- Phase 1: sidebar groups + RBAC ----------
{
  const expected = { owner: OWNER_KEYS, cashier: CASHIER_KEYS, waiter: WAITER_KEYS };
  for (const role of ['owner', 'cashier', 'waiter']) {
    const { ctx, page, errs } = await newPage({ ...viewports[0], role, lang: 'my', theme: 'light' });
    // exclusive accordion: one group's rows are mounted at a time, so expand the caps in
    // rail order and concatenate — the assembled list must still equal the role's NAV order
    const groupIds = await page.evaluate(() => [...document.querySelectorAll('.sidebar .nav-group')].map((g) => g.id));
    const keys = [];
    const groups = [];
    for (const id of groupIds) {
      const cap = page.locator(`#${id} > .nav-cap-btn`);
      if (await cap.getAttribute('aria-expanded') !== 'true') {
        await cap.click();
        await page.waitForTimeout(110);
      }
      const read = await page.evaluate((gid) => {
        const el = document.getElementById(gid);
        return {
          cap: (el.querySelector('.nav-cap-btn')?.textContent || el.querySelector('.nav-cap')?.textContent || '').trim(),
          nav: [...el.querySelectorAll('.nav-btn[data-nav]')].map((b) => b.dataset.nav)
        };
      }, id);
      keys.push(...read.nav);
      groups.push({ cap: read.cap, n: read.nav.length });
    }
    const info = { keys, groups };
    note(`RBAC ${role} sidebar keys`, JSON.stringify(info.keys) === JSON.stringify(expected[role]),
      `got ${info.keys.length}: ${info.keys.join(',')}`);
    if (role === 'owner') {
      note('owner sidebar has 9 groups of at most five rows',
        info.groups.length === 9 && info.groups.every(g => g.n >= 3 && g.n <= 5) && info.groups.map(g => g.cap).join('|').length > 0,
        info.groups.map(g => `${g.cap}(${g.n})`).join(' | '));
      note('owner settings groups are flat single-click rows',
        info.groups.filter(g => /ဆိုင်ဆက်တင်|အခြေခံ/.test(g.cap)).every(g => g.n >= 4),
        info.groups.map(g => `${g.cap}(${g.n})`).join(' | '));
    }
    if (role === 'waiter') {
      note('waiter sidebar shows only the daily-work group', info.groups.length === 1 && info.groups[0].cap === 'နေ့စဉ် အလုပ်',
        info.groups.map(g => g.cap).join(','));
    }
    if (role === 'cashier') {
      const leaked = info.keys.filter(k => OWNER_ONLY_KEYS.includes(k));
      note('cashier hides every owner-only module by default', leaked.length === 0, leaked.join(','));
    }
    note(`console clean (${role} structure)`, errs.length === 0, errs.slice(0, 2).join(' ; '));
    // mobile tiles for this role
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(250);
    await page.locator('.bottom-nav .bn-item[data-bn="more"]').click();
    await page.waitForSelector('.ms-tile[data-ms]');
    const tiles = await page.evaluate(() => [...document.querySelectorAll('.ms-tile[data-ms]')].map(b => b.dataset.ms));
    const missing = expected[role].filter(k => !tiles.includes(k));
    const extra = tiles.filter(k => !expected[role].includes(k) && !SETTINGS_EXTRA.includes(k));
    note(`${role} mobile sheet tiles cover role nav`, missing.length === 0 && (role === 'waiter' ? tiles.length === 2 : extra.length === 0),
      `tiles=${tiles.length} missing=${missing.join(',')} extra=${extra.join(',')}`);
    await ctx.close();
  }
}

// ---------- Phase 2: owner page sweep desktop light my ----------
{
  const { ctx, page, errs } = await newPage({ ...viewports[0], role: 'owner', lang: 'my', theme: 'light' });
  for (const key of OWNER_KEYS) {
    errs.length = 0;
    await gotoKey(page, key, 1280);
    const s = await snapshot(page);
    note(`desktop sweep ${key}`, s.over <= 0 && errs.length === 0 && (s.len >= 80 || s.empty),
      `over=${s.over} len=${s.len} h2="${s.h2}"${errs.length ? ' errs=' + errs.slice(0, 2).join(' ; ') : ''}`);
  }
  await ctx.close();
}

// ---------- Phase 3: new pages matrix ----------
for (const vp of viewports) {
  for (const theme of ['light', 'dark']) {
    for (const lang of ['my', 'en', 'zh']) {
      const { ctx, page, errs } = await newPage({ ...vp, role: 'owner', lang, theme });
      // phone/tablet also run all new pages through the sheet; desktop via sidebar
      for (const key of NEW_KEYS) {
        errs.length = 0;
        await gotoKey(page, key, vp.width);
        const s = await snapshot(page);
        const checks = [];
        if (s.h2 !== s.label || !s.h2) checks.push(`h2("${s.h2}")!=label("${s.label}")`);
        if (s.ptFull !== s.label) checks.push(`pt-full("${s.ptFull}")!=label("${s.label}")`);
        if (s.theme !== theme) checks.push(`theme="${s.theme}" expected="${theme}"`);
        if (s.caps.length !== 9) checks.push(`group caps=${s.caps.length}`);
        if (lang !== 'my') {
          for (const [name, val] of [['h2', s.h2], ['pt-full', s.ptFull], ['label', s.label],
            ...s.caps.map((c, i) => [`cap${i}`, c]), ...s.panelHeads.map((h, i) => [`head${i}`, h])]) {
            if (MY_RE.test(val)) checks.push(`myanmar leak in ${name}: ${val}`);
          }
        }
        if (s.over > 0) checks.push(`overflow ${s.over}px`);
        if (errs.length) checks.push(errs.slice(0, 2).join(' ; '));
        if (!(s.len >= 60 || s.empty)) checks.push(`short/blank len=${s.len}`);
        note(`${vp.name}/${theme}/${lang}/${key}`, checks.length === 0, checks.join(' | ') || `h2="${s.h2}"`);
      }
      await ctx.close();
    }
  }
}

// ---------- Phase 3b: host screens that lost panels, across viewports/themes/langs ----------
for (const vp of viewports) {
  for (const theme of ['light', 'dark']) {
    for (const lang of ['my', 'en', 'zh']) {
      const { ctx, page, errs } = await newPage({ ...vp, role: 'owner', lang, theme });
      for (const key of ['inventory', 'members', 'menu', 'reports', 'analytics']) {
        errs.length = 0;
        await gotoKey(page, key, vp.width);
        const s = await snapshot(page);
        const checks = [];
        if (s.theme !== theme) checks.push(`theme="${s.theme}"`);
        if (s.over > 0) checks.push(`overflow ${s.over}px`);
        if (errs.length) checks.push(errs.slice(0, 2).join(' ; '));
        if (!(s.len >= 60 || s.empty)) checks.push(`short/blank len=${s.len}`);
        note(`host ${vp.name}/${theme}/${lang}/${key}`, checks.length === 0, checks.join(' | ') || `over=0 len=${s.len}`);
      }
      await ctx.close();
    }
  }
}

// ---------- Phase 4: removals + new page content sanity ----------
{
  const { ctx, page, errs } = await newPage({ ...viewports[0], role: 'owner', lang: 'my', theme: 'light' });
  const mainText = () => page.evaluate(() => (document.querySelector('main')?.innerText || ''));

  await gotoKey(page, 'inventory', 1280);
  let t = await mainText();
  note('Inventory no longer renders Reorder / Recent Movements',
    !t.includes('မှာယူရန် အကြံပြုချက်') && !t.includes('မကြာမီ လှုပ်ရှားမှုများ'), '');

  await gotoKey(page, 'members', 1280);
  const mem = await page.evaluate(() => ({
    tabs: document.querySelectorAll('.member-tabs .tab, main .tabs .tab').length,
    creditsPanel: !!document.querySelector('.member-credits'),
    hasCreditsLink: [...document.querySelectorAll('main button')].some(b => (b.textContent || '').includes('အကြွေး')),
    text: document.querySelector('main')?.innerText || ''
  }));
  note('Members has no credits tab/panel, keeps credits link',
    mem.tabs === 0 && !mem.creditsPanel && mem.hasCreditsLink && !mem.text.includes('အကြွေး မှတ်တမ်း'), JSON.stringify({ tabs: mem.tabs, panel: mem.creditsPanel, link: mem.hasCreditsLink }));

  await gotoKey(page, 'menu', 1280);
  t = await mainText();
  const menu = await page.evaluate(() => ({
    tabs: document.querySelectorAll('main .tabs .tab').length,
    heads: [...document.querySelectorAll('main h2, main h3')].map(h => h.textContent.trim())
  }));
  note('MenuAdmin no longer has tabs/categories/promotions',
    menu.tabs === 0 && !menu.heads.some(h => h.includes('အမျိုးအစားများ (Type') || h === 'ပရိုမိုးရှင်း') && !t.includes('ပရိုမိုးရှင်း အသစ်'), JSON.stringify(menu));

  await gotoKey(page, 'reports', 1280);
  t = await mainText();
  note('Reports no longer renders shift panel/history',
    !t.includes('ဆိုင် ဖွင့်/ပိတ် · ငွေရှင်း') && !t.includes('ဆိုင်ဖွင့်/ပိတ် မှတ်တမ်း'), '');

  await gotoKey(page, 'analytics', 1280);
  t = await mainText();
  note('Analytics no longer renders expiring panel', !t.includes('သက်တမ်း နီးကပ်နေသော ပစ္စည်းများ'), '');

  // content parity against the API
  await gotoKey(page, 'menu-categories', 1280);
  const catCards = await page.locator('.cat-manage-card').count();
  note('MenuCategories cards match API', catCards === apiCats.length, `ui=${catCards} api=${apiCats.length}`);

  await gotoKey(page, 'promotions', 1280);
  const promoCount = await page.evaluate(() => document.querySelectorAll('.promo-card').length || (document.querySelector('main .empty') ? 0 : -1));
  note('Promotions cards match API', promoCount === apiPromos.length, `ui=${promoCount} api=${apiPromos.length}`);

  await gotoKey(page, 'credits', 1280);
  const credCount = await page.evaluate(() => document.querySelectorAll('.credit-row').length || (document.querySelector('main .empty') ? 0 : -1));
  note('Credits rows match API', credCount === apiCredits.length, `ui=${credCount} api=${apiCredits.length}`);

  await gotoKey(page, 'reorder', 1280);
  const reorderCount = await page.evaluate(() => {
    const rows = document.querySelectorAll('main table tbody tr').length;
    return rows || (document.querySelector('main .empty') ? 0 : -1);
  });
  note('Reorder rows match API', reorderCount === apiReorder.rows.length, `ui=${reorderCount} api=${apiReorder.rows.length}`);

  await gotoKey(page, 'expiring', 1280);
  const expCount = await page.evaluate(() => {
    const rows = document.querySelectorAll('main table tbody tr').length;
    return rows || (document.querySelector('main .empty') ? 0 : -1);
  });
  note('Expiring rows match API', expCount === apiExpiring.rows.length, `ui=${expCount} api=${apiExpiring.rows.length}`);

  await gotoKey(page, 'stock-moves', 1280);
  const moveCount = await page.evaluate(() => {
    const rows = document.querySelectorAll('main table tbody tr').length;
    return rows || (document.querySelector('main .empty') ? 0 : -1);
  });
  const apiMoveCount = apiMoves.rows.length;
  note('StockMovements renders backend rows', moveCount === apiMoveCount,
    `ui=${moveCount} api=${apiMoveCount}`);

  await gotoKey(page, 'shifts', 1280);
  const shiftInfo = await page.evaluate(() => ({
    formula: document.querySelector('.shift-formula')?.textContent || '',
    grid: document.querySelector('.shift-grid')?.textContent || '',
    historyRows: document.querySelectorAll('main table tbody tr').length
  }));
  const fmt = (n) => `${Number(n || 0).toLocaleString('en-US')}`;
  const formulaOk = !!curShift?.expectedCash &&
    shiftInfo.formula.includes(fmt(curShift.expectedCash)) &&
    shiftInfo.formula.includes(fmt(curShift.creditCash || 0));
  note('Shifts page shows live formula with expected cash & creditCash',
    formulaOk && shiftInfo.historyRows >= 1,
    `formula="${shiftInfo.formula.slice(0, 140)}" expected=${curShift?.expectedCash} creditCash=${curShift?.creditCash}`);

  // ---------- split screens: entry/log, product dictionaries, reports, settings ----------
  const countRows = () => page.evaluate(() => {
    const rows = document.querySelectorAll('main table tbody tr').length;
    return rows || (document.querySelector('main .empty') ? 0 : -1);
  });

  await gotoKey(page, 'purchasing', 1280);
  const purInfo = await page.evaluate(() => ({
    tabs: document.querySelectorAll('main .tabs .tab').length,
    cards: document.querySelectorAll('main .po-card').length,
    historyLink: [...document.querySelectorAll('main button')].some(b => (b.textContent || '').replace(/\s+/g, '').includes('အဝယ်မှတ်တမ်း'))
  }));
  note('Purchasing is entry-only with history link',
    purInfo.tabs === 0 && purInfo.cards === 0 && purInfo.historyLink, JSON.stringify(purInfo));

  await gotoKey(page, 'purchase-history', 1280);
  const receiptCards = await page.evaluate(() => document.querySelectorAll('main .po-card').length || (document.querySelector('main .empty') ? 0 : -1));
  note('PurchaseHistory cards match API', receiptCards === apiReceipts.length, `ui=${receiptCards} api=${apiReceipts.length}`);

  await gotoKey(page, 'product-categories', 1280);
  const catInfo = await page.evaluate(() => ({
    tabs: document.querySelectorAll('main .tabs .tab, main .ps-tabs .tab').length,
    hasShortCol: (document.querySelector('main table thead')?.textContent || '').includes('အတိုကောက်')
  }));
  const catRows = await countRows();
  note('ProductCategories rows match API, no tabs', catRows === apiProdCats.length && catInfo.tabs === 0 && !catInfo.hasShortCol,
    `ui=${catRows} api=${apiProdCats.length} ${JSON.stringify(catInfo)}`);

  await gotoKey(page, 'product-units', 1280);
  const unitInfo = await page.evaluate(() => ({
    tabs: document.querySelectorAll('main .tabs .tab, main .ps-tabs .tab').length,
    hasShortCol: (document.querySelector('main table thead')?.textContent || '').includes('အတိုကောက်')
  }));
  const unitRows = await countRows();
  note('ProductUnits rows match API + short column, no tabs', unitRows === apiProdUnits.length && unitInfo.tabs === 0 && (apiProdUnits.length === 0 || unitInfo.hasShortCol),
    `ui=${unitRows} api=${apiProdUnits.length} ${JSON.stringify(unitInfo)}`);

  await gotoKey(page, 'performance', 1280);
  const perfInfo = await page.evaluate(() => ({
    alcBars: document.querySelectorAll('main .alch-bars').length,
    staffPanel: !!document.querySelector('main .cmp-panel'),
    noRecords: !!document.querySelector('main .empty'),
    text: document.querySelector('main')?.innerText || ''
  }));
  note('Performance is staff-only (no alcohol panel)',
    perfInfo.alcBars === 0 && !perfInfo.text.includes('အရက်/ဘီယာ') &&
    (perfInfo.staffPanel || perfInfo.noRecords), JSON.stringify(perfInfo));

  await gotoKey(page, 'alcohol', 1280);
  const alcInfo = await page.evaluate(() => ({
    bars: document.querySelectorAll('main .alch-bars').length,
    stats: document.querySelectorAll('main .stat-card-modern').length,
    text: document.querySelector('main')?.innerText || ''
  }));
  note('AlcoholReport renders summary + chart only',
    alcInfo.bars > 0 && alcInfo.stats === 2 && !alcInfo.text.includes('ဝန်ထမ်းအလိုက် လုပ်ဆောင်ချက်'),
    JSON.stringify({ bars: alcInfo.bars, stats: alcInfo.stats }));

  const settingsPages = {};
  for (const key of ['settings', 'settings-tables', 'settings-staff', 'settings-roles', 'settings-printer']) {
    await gotoKey(page, key, 1280);
    settingsPages[key] = await page.evaluate(() => ({
      hero: !!document.querySelector('main .shop-hero'),
      printerHelp: !!document.querySelector('main .printer-help'),
      permToggles: document.querySelectorAll('main .perm-toggle').length,
      text: document.querySelector('main')?.innerText || ''
    }));
  }
  note('Settings split: each section renders only its own panel',
    settingsPages.settings.hero && !settingsPages.settings.printerHelp &&
    !settingsPages.settings.text.includes('စားပွဲ စီမံ') && !settingsPages.settings.text.includes('ဝန်ထမ်း စီမံ') &&
    !settingsPages['settings-tables'].hero && settingsPages['settings-tables'].text.includes('စားပွဲ စီမံ') &&
    !settingsPages['settings-staff'].hero && settingsPages['settings-staff'].text.includes('ဝန်ထမ်း စီမံ') &&
    !settingsPages['settings-printer'].hero && settingsPages['settings-printer'].printerHelp &&
    !settingsPages['settings-roles'].hero && settingsPages['settings-roles'].permToggles === 60,
    JSON.stringify(Object.fromEntries(Object.entries(settingsPages).map(([k, v]) => [k, { hero: v.hero, printerHelp: v.printerHelp, t: v.permToggles }]))));

  note('console clean (removals/sanity)', errs.length === 0, errs.slice(0, 2).join(' ; '));
  await ctx.close();
}

await browser.close();
const bad = log.filter(l => !l.ok).length;
console.log(`\n=== NAV VERIFY: ${bad}/${log.length} failing ===`);
process.exit(bad ? 1 : 0);
