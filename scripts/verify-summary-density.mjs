/* Summary card density gate — every stat card renders inside SummarySection's
   .dsummary-body, so one CSS contract sizes all four families (modern / plain /
   glance / ps-stat). This gate pins that contract:
   card height, padding, label/value type scale, no clipped amounts, no document
   overflow — across the summary screens, 3-4 viewport tiers and both themes — and
   proves the older .stat-grid.compact tier was not overwritten.

   Usage:
     node scripts/verify-summary-density.mjs
     SD_SCREENS=dashboard,costs node scripts/verify-summary-density.mjs
   The release gate passes SD_APP/SD_API pointing at its own throwaway server.
*/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const SHOTS = 'data/verify-shots';
const log = [];
const note = (t, ok, d = '') => { const line = `${ok ? 'PASS' : 'FAIL'} ${t}${d ? ' :: ' + d : ''}`; log.push(line); console.log(line); };

/* Screens that own a summary block, and what that block must contain.
   `modern`/`plain`/`glance`/`ps` are minimum card counts — counts can only be exceeded by
   data-dependent extra cards, never dropped by a restyle. */
const SCREENS = [
  { key: 'menu', plain: 3 }, { key: 'inventory', plain: 3 }, { key: 'purchase-history', modern: 4 },
  { key: 'suppliers', modern: 1 }, { key: 'menu-categories', plain: 3 }, { key: 'promotions', plain: 3 },
  { key: 'members', plain: 3 }, { key: 'credits', plain: 2 }, { key: 'product-categories', ps: 2 },
  { key: 'product-units', ps: 2 }, { key: 'stock-moves', plain: 1 }, { key: 'reorder', plain: 3 },
  { key: 'expiring', plain: 3 }, { key: 'sales', plain: 3 }, { key: 'expenses', plain: 3 },
  { key: 'audit', plain: 1 }, { key: 'reports', plain: 9 }, { key: 'analytics', plain: 3 },
  { key: 'compare', modern: 4 }, { key: 'costs', modern: 8 }, { key: 'performance', plain: 3 },
  { key: 'alcohol', modern: 2 }, { key: 'dashboard', modern: 6 }, { key: 'kitchen', plain: 2 },
  /* panel-shaped summaries: the block is a totals grid / shift readout, not stat cards */
  { key: 'purchasing', panel: true }, { key: 'shifts', panel: true }, { key: 'expensecats', plain: 2 },
  { key: 'payments', plain: 2 }, { key: 'tables', glance: 4 },
];
/* the annotated block plus one representative of every card family */
const DETAIL = ['dashboard', 'purchase-history', 'suppliers', 'compare', 'costs', 'alcohol', 'tables', 'reports'];
/* compact screens that still carry a small hint line — the tier's own signature */
const COMPACT = ['audit', 'stock-moves', 'inventory', 'menu'];
/* the compact tier must stay at or under the plain ceiling */
const capCompact = (w) => (w >= 360 ? 78 : 92);

const TIERS = [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'phone', width: 390, height: 844 },
  { name: 'small', width: 320, height: 568 },
];
/* measured ceilings: modern cards were 129px @1280 and 146-163px on a phone.
   plain cards split by whether they carry a data-bearing hint line — a 2-line
   `small` (the reports / analytics contract) is allowed 10px more than a bare one. */
const capModern = (w) => (w >= 1000 ? 92 : w >= 700 ? 100 : w >= 360 ? 108 : 120);
const capPlain = (w) => (w >= 360 ? 78 : 92);
const capPlainHint = (w) => (w >= 360 ? 88 : 102);
const capGlance = (w) => (w >= 360 ? 64 : 74);

const owned = process.env.SD_APP ? null : (() => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ui-density-'));
  const port = 4750 + Math.floor(Math.random() * 100);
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
const APP = process.env.SD_APP || owned.base;
const API = process.env.SD_API || owned.base;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${API}/api/health`)).ok) return; } catch {}
    await sleep(200);
  }
  throw new Error(`Server did not start.\n${owned.log}`);
}

const session = await (async () => {
  await waitForServer();
  const res = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: process.env.SD_PIN || '1234' }),
  });
  const json = await res.json();
  if (!json.token) throw new Error(`owner login failed: ${JSON.stringify(json)}`);
  return json;
})();

const browser = await chromium.launch();

async function newPage({ width, height, theme }) {
  const ctx = await browser.newContext({
    viewport: { width, height }, deviceScaleFactor: 1,
    isMobile: width <= 720, hasTouch: width <= 720, locale: 'my-MM',
  });
  await ctx.addInitScript(({ auth, theme }) => {
    localStorage.setItem('pos_auth', JSON.stringify(auth));
    localStorage.setItem('pos_lang', 'my');
    localStorage.setItem('pos_theme', theme);
    localStorage.setItem('pos_nav_group', 'work');
  }, { auth: session, theme });
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.app', { timeout: 15000 });
  await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2500 }).catch(() => {});
  await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(250);
  return { ctx, page, errs };
}

const signature = () => {
  const h = document.querySelector('main h2, main h3, main .toolbar-title');
  return `${(h?.textContent || '').trim().slice(0, 30)}|${(document.querySelector('main')?.innerText || '').length}`;
};

// desktop sidebar groups are an exclusive accordion, so a row only exists once its own
// group header is expanded; open caps in order until this key is reachable
// (the phone drawer renders every group open, so it needs nothing there)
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
    const parent = page.locator('.sidebar .nav-btn[data-nav="settings"]');
    if (await parent.count() && await parent.getAttribute('aria-expanded') !== 'true') {
      await parent.click();
      await page.waitForTimeout(110);
    }
    if (await page.locator(sel).count()) return;
  }
}

async function gotoKey(page, key, width) {
  const before = await page.evaluate(signature);
  if (width > 980) {
    await revealCap(page, key);
    const sub = page.locator(`.sidebar .nav-sub-btn[data-nav="${key}"]`);
    const main = page.locator(`.sidebar .nav-btn[data-nav="${key}"]`);
    if (await sub.count()) await sub.first().click();
    else if (await main.count()) await main.first().click();
    else {
      await page.locator('.sidebar .nav-btn[data-nav="settings"]').click();
      await page.waitForSelector(`.sidebar .nav-sub-btn[data-nav="${key}"]`);
      await page.locator(`.sidebar .nav-sub-btn[data-nav="${key}"]`).click();
    }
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
      await page.locator('.sidebar .nav-btn[data-nav="${key}"]').first().click();
    }
  }
  await page.waitForFunction(signature, { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(400);
  return (await page.evaluate(signature)) !== before;
}

/* the wide tiers toggle with a bar chip, the phone tier folds it into the toolbar's ⊞ sheet */
async function ensureOpen(page) {
  if (await page.locator('.dsummary-body').count()) return true;
  const chip = page.locator('.qbar .dchip[data-tone="summary"]');
  if (await chip.count() && await chip.first().isVisible()) {
    await chip.first().click({ timeout: 2500 }).catch(() => {});
    await page.waitForTimeout(320);
    if (await page.locator('.dsummary-body').count()) return true;
  }
  const more = page.locator('.qbar .dchip[data-tone="more"]');
  if (await more.count() && await more.first().isVisible()) {
    await more.first().click({ timeout: 2500 }).catch(() => {});
    await page.waitForTimeout(380);
    const opt = page.locator('.dsheet .doption:has(.dmed[data-tone="summary"])');
    if (await opt.count()) {
      await opt.first().click({ timeout: 2500 }).catch(() => {});
      await page.waitForTimeout(420);
    } else {
      await page.keyboard.press('Escape').catch(() => {});
    }
  }
  return !!await page.locator('.dsummary-body').count();
}

const measure = () => {
  const px = (v) => parseFloat(v) || 0;
  const body = document.querySelector('.dsummary-body');
  const pick = (sel) => [...document.querySelectorAll(sel)];
  const cards = (sel, labelSel, cap) => pick(sel).map((el) => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const value = el.querySelector('.scm-value, strong');
    const label = el.querySelector(labelSel);
    return {
      h: Math.round(r.height),
      padTop: px(cs.paddingTop),
      vFont: value ? px(getComputedStyle(value).fontSize) : 0,
      lFont: label ? px(getComputedStyle(label).fontSize) : 0,
      clipped: !!value && value.scrollWidth > value.clientWidth + 1,
      labelClip: !!label && label.scrollHeight > label.clientHeight + 1,
      sub: !!el.querySelector('small'),
      empty: !(el.innerText || '').trim(),
      over: cap ? Math.round(r.height) > cap : false,
    };
  });
  const modern = cards('.dsummary-body .stat-card-modern', '.scm-title, span');
  const plain = cards('.dsummary-body .stat-card', '.stat-label, .small, span');
  const glance = cards('.dsummary-body .glance-card', '.glance-cap, .small, span');
  const ps = cards('.dsummary-body .dcard.ps-stat', '.small, span');
  const compactSmall = document.querySelector('.stat-grid.compact .stat-card small');
  return {
    bodyH: Math.round(body?.getBoundingClientRect().height || 0),
    overflow: document.documentElement.scrollWidth - innerWidth,
    modern, plain, glance, ps,
    compact: compactSmall ? { display: getComputedStyle(compactSmall).display, h: Math.round(compactSmall.closest('.stat-card').getBoundingClientRect().height) } : null,
  };
};

const checkGeometry = (label, m, w, fails, extra = []) => {
  const bare = m.plain.filter((c) => !c.sub);
  const hint = m.plain.filter((c) => c.sub);
  const families = [
    ['modern', m.modern, capModern(w)],
    ['plain', bare, capPlain(w)],
    ['plain-hint', hint, capPlainHint(w)],
    ['glance', m.glance, capGlance(w)],
    ['ps', m.ps, capGlance(w)],
  ];
  for (const [kind, list, cap] of families) {
    const tall = list.filter((c) => c.h > cap).map((c) => c.h);
    if (tall.length) fails.push(`${kind}-tall=${[...new Set(tall)].join('/')}>${cap}`);
    if (list.some((c) => c.padTop > 12)) fails.push(`${kind}-pad=${[...new Set(list.map((c) => c.padTop))].join('/')}`);
    if (list.some((c) => c.vFont > 17)) fails.push(`${kind}-value=${[...new Set(list.map((c) => c.vFont))].join('/')}`);
    if (list.some((c) => c.lFont && c.lFont < 10.5)) fails.push(`${kind}-label=${[...new Set(list.map((c) => c.lFont))].join('/')}`);
    if (list.some((c) => c.clipped)) fails.push(`${kind}-clipped`);
    if (kind !== 'glance' && list.some((c) => c.labelClip)) fails.push(`${kind}-label-clip`);
    if (list.some((c) => c.empty)) fails.push(`${kind}-empty`);
  }
  if (m.overflow > 0) fails.push(`doc-overflow=${m.overflow}`);
  for (const e of extra) if (!e.cond) fails.push(e.msg);
  const h = [...m.modern, ...m.plain, ...m.glance, ...m.ps].map((c) => c.h);
  note(label, !fails.length, fails.join(' ') || `max=${Math.max(0, ...h)} body=${m.bodyH} n=${h.length}`);
  return !fails.length;
};

let bad = 0;
const only = process.env.SD_SCREENS ? process.env.SD_SCREENS.split(',') : null;
const want = (list) => (only ? list.filter((s) => only.includes(s.key || s)) : list);

// ---- pass 1: the density contract on every summary screen, light, desktop + phone
for (const tier of [TIERS[0], TIERS[2]]) {
  const { ctx, page, errs } = await newPage({ ...tier, theme: 'light' });
  for (const screen of want(SCREENS)) {
    errs.length = 0;
    await gotoKey(page, screen.key, tier.width).catch(() => {});
    const opened = await ensureOpen(page);
    const fails = [];
    if (!opened) {
      fails.push('summary-not-open');
      note(`SD ${screen.key}/${tier.name}`, false, fails.join(' '));
      bad++;
      continue;
    }
    const m = await page.evaluate(measure);
    const total = m.modern.length + m.plain.length + m.glance.length + m.ps.length;
    const need = (screen.modern || 0) + (screen.plain || 0) + (screen.glance || 0) + (screen.ps || 0);
    if (screen.panel) {
      if (m.bodyH < 40) fails.push(`panel=${m.bodyH}`);
    } else if (total < need) fails.push(`cards=${total}<${need}`);
    if (screen.modern && m.modern.length < screen.modern) fails.push(`modern=${m.modern.length}<${screen.modern}`);
    if (screen.plain && m.plain.length < screen.plain) fails.push(`plain=${m.plain.length}<${screen.plain}`);
    if (screen.glance && m.glance.length < screen.glance) fails.push(`glance=${m.glance.length}<${screen.glance}`);
    if (screen.ps && m.ps.length < screen.ps) fails.push(`ps=${m.ps.length}<${screen.ps}`);
    if (errs.length) fails.push(`errors(${errs.length})=${errs[0].slice(0, 60)}`);
    if (!checkGeometry(`SD ${screen.key}/${tier.name}`, m, tier.width, fails)) bad++;
    else if (process.env.SD_KEEP === '1') await page.screenshot({ path: `${SHOTS}/sd-${screen.key}-${tier.name}.png` });
  }
  await ctx.close();
}

// ---- pass 2: the annotated screens in every tier and both themes
for (const theme of ['light', 'dark']) {
  for (const tier of TIERS) {
    const { ctx, page, errs } = await newPage({ ...tier, theme });
    for (const key of want(DETAIL.filter((k) => SCREENS.some((s) => s.key === k)))) {
      errs.length = 0;
      await gotoKey(page, key, tier.width).catch(() => {});
      const opened = await ensureOpen(page);
      const fails = [];
      if (!opened) fails.push('summary-not-open');
      let m = { modern: [], plain: [], glance: [], ps: [], bodyH: 0, overflow: 0 };
      if (opened) m = await page.evaluate(measure);
      if (key === 'purchase-history' && tier.width >= 1000 && m.bodyH > 110) fails.push(`block=${m.bodyH}>110`);
      if (key === 'dashboard' && tier.width >= 1000 && m.modern.length && new Set(m.modern.map((c) => Math.round(c.h / 6))).size > 3) {
        fails.push(`ragged=${m.modern.map((c) => c.h).join('/')}`);
      }
      if (errs.length) fails.push(`errors(${errs.length})=${errs[0].slice(0, 60)}`);
      if (!checkGeometry(`SDX ${key}/${tier.name}/${theme}`, m, tier.width, fails)) bad++;
      else if (process.env.SD_KEEP === '1') await page.screenshot({ path: `${SHOTS}/sdx-${key}-${tier.name}-${theme}.png` });
    }
    await ctx.close();
  }
}

// ---- pass 3: the pre-existing compact tier must keep its own smaller numbers
for (const key of want(COMPACT.filter((k) => SCREENS.some((s) => s.key === k)))) {
  for (const tier of [TIERS[0], TIERS[2]]) {
    const { ctx, page } = await newPage({ ...tier, theme: 'light' });
    await gotoKey(page, key, tier.width).catch(() => {});
    const opened = await ensureOpen(page);
    const m = opened ? await page.evaluate(measure) : null;
    const fails = [];
    if (!opened || !m?.compact) fails.push('no-compact-card');
    else {
      if (m.compact.display !== 'none') fails.push(`compact-small=${m.compact.display}`);
      if (m.compact.h > capCompact(tier.width)) fails.push(`compact-h=${m.compact.h}>${capCompact(tier.width)}`);
    }
    note(`SDC ${key}/${tier.name}`, !fails.length, fails.join(' ') || (m ? `compact=${m.compact.h}px small=${m.compact.display}` : ''));
    if (fails.length) bad++;
    await ctx.close();
  }
}

await browser.close();
if (owned) {
  owned.server.kill();
  await sleep(400);
  fs.rmSync(owned.tmp, { recursive: true, force: true });
}

console.log(`\n=== SUMMARY DENSITY VERIFY: ${bad} failing ===`);
process.exit(bad ? 1 : 0);
