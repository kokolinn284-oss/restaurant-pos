/* Toolbar standard gate — one unified query/action bar per screen.
   Checks slot order, single row, uniform height/radius/gap, right-cluster
   visibility, zero overflow and — at the wide tier — that every control keeps
   its text label, on every screen at 4 viewports x 2 themes.
   Two extra probes cover the summary chip behaviour that geometry cannot see:
   the wide tier must persist a collapse across navigation, and the phone tier
   must fold the toggle into the ⊞ More sheet instead of showing a bar chip.

   Usage:
     npm run dev            (vite on :5173) + node server/index.js (:3000)
     node scripts/verify-toolbars.mjs
     TB_SCREENS=menu,inventory TB_VIEWPORTS=phone node scripts/verify-toolbars.mjs
     TB_VIEWPORTS=wide node scripts/verify-toolbars.mjs   (label-visibility proof)
     TB_KEEP=1 node scripts/verify-toolbars.mjs     (screenshots for every pass too)
*/
import { chromium } from 'playwright';

const APP = process.env.TB_APP || 'http://127.0.0.1:5173/';
const API = process.env.TB_API || 'http://127.0.0.1:3000';
const PINS = { owner: '1234', cashier: '1111', waiter: '2222' };
const SHOTS = 'data/verify-shots';
const KEEP = process.env.TB_KEEP === '1';
const log = [];
const note = (label, ok, detail = '') => {
  const line = `${ok ? 'PASS' : 'FAIL'} ${label}${detail ? ' :: ' + detail : ''}`;
  log.push(line);
  console.log(line);
};

/* bar: query = search/filter screen, action = header actions only
   add: screen owns a primary emerald action · range: date slot is filled
   summary: screen renders a summary block, so the bar must carry its toggle */
const SCREENS = [
  { key: 'menu', bar: 'query', add: true, range: false, summary: true },
  { key: 'inventory', bar: 'query', add: true, range: false, summary: true },
  { key: 'purchase-history', bar: 'query', add: false, range: true, summary: true },
  { key: 'suppliers', bar: 'query', add: true, range: true, summary: true },
  { key: 'menu-categories', bar: 'query', add: true, range: false, summary: true },
  { key: 'promotions', bar: 'query', add: true, range: false, summary: true },
  { key: 'members', bar: 'query', add: true, range: false, summary: true },
  { key: 'credits', bar: 'query', add: false, range: true, summary: true },
  { key: 'product-categories', bar: 'query', add: true, range: false, summary: true },
  { key: 'product-units', bar: 'query', add: true, range: false, summary: true },
  { key: 'stock-moves', bar: 'query', add: false, range: true, summary: true },
  { key: 'reorder', bar: 'query', add: false, range: true, summary: true },
  { key: 'expiring', bar: 'query', add: false, range: true, summary: true },
  { key: 'sales', bar: 'query', add: false, range: true, summary: true },
  { key: 'expenses', bar: 'query', add: true, range: true, summary: true },
  { key: 'audit', bar: 'query', add: false, range: true, summary: true },
  { key: 'reports', bar: 'range', add: false, range: true, summary: true },
  { key: 'analytics', bar: 'range', add: false, range: true, summary: true },
  { key: 'compare', bar: 'range', add: false, range: true, summary: true },
  { key: 'costs', bar: 'range', add: false, range: true, summary: true },
  { key: 'performance', bar: 'range', add: false, range: true, summary: true },
  { key: 'alcohol', bar: 'range', add: false, range: true, summary: true },
  { key: 'dashboard', bar: 'action', add: false, range: false, summary: true },
  { key: 'kitchen', bar: 'action', add: false, range: false, summary: true },
  { key: 'purchasing', bar: 'action', add: true, range: false, summary: true },
  { key: 'shifts', bar: 'action', add: true, range: false, summary: true },
  { key: 'expensecats', bar: 'query', add: true, range: false, summary: true },
  { key: 'payments', bar: 'query', add: true, range: false, summary: true },
  { key: 'settings', bar: 'action', add: true, range: false },
  { key: 'settings-tables', bar: 'action', add: true, range: false },
  { key: 'settings-staff', bar: 'action', add: true, range: false },
  { key: 'settings-roles', bar: 'action', add: true, range: false },
  { key: 'settings-printer', bar: 'action', add: false, range: false },
  { key: 'tables', bar: 'action', add: false, range: false, summary: true },
];

const VIEWPORTS = {
  desktop: { width: 1280, height: 800, h: 40, r: '11px' },
  tablet: { width: 768, height: 1024, h: 40, r: '11px' },
  phone: { width: 390, height: 844, h: 42, r: '10px' },
  // ≥1421px is the tier where no label may collapse — the proof that the
  // container/media tiers above are the only thing hiding text.
  wide: { width: 1600, height: 900, h: 40, r: '11px', labels: true },
};
const wantViewports = (process.env.TB_VIEWPORTS || Object.keys(VIEWPORTS).join(',')).split(',');
const wantThemes = (process.env.TB_THEMES || 'light,dark').split(',');
const only = process.env.TB_SCREENS ? process.env.TB_SCREENS.split(',') : null;
const screens = only ? SCREENS.filter((s) => only.includes(s.key)) : SCREENS;

const sessions = {};
for (const [role, pin] of Object.entries(PINS)) {
  sessions[role] = await (await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }),
  })).json();
}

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
  }, { auth: sessions.owner, theme });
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
  // a shop with no open shift auto-prompts "Shift ဖွင့်" on boot, and that overlay
  // swallows every sidebar click — dismiss it so the gate needs no seeded shift
  await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2500 }).catch(() => {});
  await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 2000 }).catch(() => {});
  await page.waitForTimeout(300);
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
      await page.locator(`.sidebar .nav-btn[data-nav="${key}"]`).first().click();
    }
  }
  await page.waitForFunction(signature, { timeout: 6000 }).catch(() => {});
  await page.waitForTimeout(450);
  const after = await page.evaluate(signature);
  if (after !== before) return after.split('|')[0];
  // the POS screens are the default view: a nav click keeps the same screen,
  // so prove the landing instead of trusting a signature change
  const active = await page.locator(
    `.sidebar .nav-btn[data-nav="${key}"].active, .sidebar .nav-sub-btn[data-nav="${key}"].active, .bottom-nav .bn-item[data-bn="${key}"].active`
  ).count();
  return active ? after.split('|')[0] : 'NAV-FAIL';
}

const measure = () => {
  const R = (el) => el.getBoundingClientRect();
  const bars = [...document.querySelectorAll('.data-toolbar.qbar')];
  const bar = bars[0];
  const out = {
    bars: bars.length,
    legacy: document.querySelectorAll('.toolbar-row.page-toolbar, .cmp-presets').length,
    pageHeadCtrl: [...document.querySelectorAll('.page-head button, .page-head input, .page-head select')].filter((el) => !el.closest('.qbar')).length,
    over: document.documentElement.scrollWidth - window.innerWidth,
  };
  if (!bar) return out;
  const tag = (el) => {
    if (el.classList.contains('qbar-spacer')) return 'spacer';
    if (el.classList.contains('toolbar-search-group')) return 'search';
    if (el.classList.contains('qbar-presets')) return 'presets';
    if (el.classList.contains('qbar-tools')) return 'tools';
    if (el.classList.contains('qbar-add')) return 'add';
    if (el.classList.contains('qbar-start') || el.classList.contains('qbar-end')) return 'legacy-slot';
    if (el.matches('.dchip')) return `chip:${el.dataset.tone || ''}`;
    return el.tagName.toLowerCase();
  };
  const allKids = [...bar.children].filter((el) => R(el).width > 0);
  const kids = allKids.filter((el) => !el.classList.contains('qbar-spacer'));
  const ctrls = [...bar.querySelectorAll('.btn, .dchip, .search-box, .search-toggle, .icon-btn')].filter((el) => R(el).height > 0);
  const tops = new Set(kids.map((el) => Math.round(R(el).top / 6) * 6));
  const add = bar.querySelector('.qbar-add .btn');
  const moreChip = bar.querySelector('.dchip[data-tone="more"]');
  out.rows = tops.size;
  out.tops = kids.map((el) => `${tag(el)}@${Math.round(R(el).top)}/${Math.round(R(el).height)}`);
  out.kidCls = allKids.map(tag);
  // a spacer legitimately separates the left query cluster from the right action cluster
  out.gaps = allKids.slice(1).map((el, i) => (
    el.classList.contains('qbar-spacer') || allKids[i].classList.contains('qbar-spacer') ? null
      : Math.round(R(el).left - R(allKids[i]).right)
  )).filter((g) => g !== null);
  out.heights = [...new Set(ctrls.map((el) => Math.round(R(el).height)))];
  out.radius = [...new Set(ctrls.map((el) => getComputedStyle(el).borderTopLeftRadius))];
  out.scroll = { sw: bar.scrollWidth, cw: bar.clientWidth };
  out.lastRight = Math.round(R(kids[kids.length - 1]).right);
  out.barRight = Math.round(R(bar).right);
  out.vw = window.innerWidth;
  out.hasAdd = !!add;
  out.addRight = add ? Math.round(R(add).right) : 0;
  out.moreRight = moreChip ? Math.round(R(moreChip).right) : 0;
  out.moreLast = !!kids[kids.length - 1]?.matches('.dchip[data-tone="more"]');
  out.searchFirst = !!kids[0]?.matches('.toolbar-search-group, .qbar-presets');
  out.toolsInDom = !!bar.querySelector('.qbar-tools');
  out.leftOfSearch = kids.length && kids[0]?.matches('.qbar-tools, .qbar-start') ? true : false;
  // wide tier proof: every labelled control must actually render its text, and
  // none of that text may be ellipsised. Icon-only by design: More, Summary.
  const labelProbe = (el) => {
    const nodes = [...el.querySelectorAll('.dchip-label, .lbl')]
      .concat([...el.querySelectorAll('span')].filter((s) => !/(^|\s)(badge|dchip-badge|chip-badge)(\s|$)/.test(s.className) && (s.textContent || '').trim()));
    const own = [...el.childNodes].filter((n) => n.nodeType === 3 && (n.textContent || '').trim());
    const range = document.createRange();
    let widest = 0;
    let clipped = false;
    for (const n of [...nodes, ...own]) {
      range.selectNodeContents(n);
      const w = range.getBoundingClientRect().width;
      if (w > widest) widest = w;
      if (n.nodeType === 1 && n.scrollWidth > n.clientWidth + 1) clipped = true;
    }
    return { w: Math.round(widest), clipped };
  };
  const named = (el) => (el.getAttribute('title') || el.textContent || el.className).trim().replace(/\s+/g, ' ').slice(0, 20);
  const labelled = [...bar.querySelectorAll('.dchip, .qbar-tools > .btn, .qbar-add .btn')]
    .filter((el) => R(el).height > 0)
    // More and Summary are icon-only by design, and so is a screen that opts the
    // CTA out of words (.icon-cta) — it must stay a wide, named target instead.
    .filter((el) => !el.matches('.dchip[data-tone="more"], .dchip[data-tone="summary"], .qbar-add .btn.icon-cta'));
  const iconCta = bar.querySelector('.qbar-add .btn.icon-cta');
  out.iconCta = iconCta
    ? { w: Math.round(R(iconCta).width), named: !!(iconCta.getAttribute('aria-label') || iconCta.getAttribute('title')) }
    : null;
  out.labelless = [];
  out.truncated = [];
  for (const el of labelled) {
    const p = labelProbe(el);
    if (!p.w) out.labelless.push(named(el));
    else if (p.clipped) out.truncated.push(named(el));
  }
  out.labelled = labelled.length;
  return out;
};

for (const vpName of wantViewports) {
  const vp = VIEWPORTS[vpName];
  if (!vp) { console.log('unknown viewport', vpName); continue; }
  for (const theme of wantThemes) {
    const { ctx, page, errs } = await newPage({ width: vp.width, height: vp.height, theme });
    for (const screen of screens) {
      errs.length = 0;
      const head = await gotoKey(page, screen.key, vp.width).catch(() => 'NAV-FAIL');
      if (head === 'NAV-FAIL' || head === 'NO-HEAD') {
        note(`TB ${screen.key}/${vpName}/${theme}`, false, `nav did not change screen (head="${head}")`);
        continue;
      }
      const m = await page.evaluate(measure);
      const fails = [];
      if (m.bars !== 1) fails.push(`bars=${m.bars}`);
      if (m.legacy) fails.push(`legacy-bars=${m.legacy}`);
      if (m.pageHeadCtrl) fails.push(`page-head-controls=${m.pageHeadCtrl}`);
      if (m.over > 0) fails.push(`page-overflow=${m.over}px`);
      if (!m.bars) { note(`TB ${screen.key}/${vpName}/${theme}`, false, fails.join(' ')); if (KEEP) await page.screenshot({ path: `${SHOTS}/tb-${screen.key}-${vpName}-${theme}.png` }); continue; }
      if (m.rows !== 1) fails.push(`rows=${m.rows} [${(m.tops || []).join(' ')}]`);
      if (m.heights.length !== 1) fails.push(`heights=${m.heights.join('/')}`);
      else if (Math.abs(m.heights[0] - vp.h) > 1) fails.push(`height=${m.heights[0]} want ${vp.h}`);
      if (m.radius.length !== 1) fails.push(`radius=${m.radius.join('/')}`);
      else if (m.radius[0] !== vp.r) fails.push(`radius=${m.radius[0]} want ${vp.r}`);
      if (m.iconCta) {
        if (!m.iconCta.named) fails.push('icon-cta-unlabelled');
        if (m.iconCta.w < 56) fails.push(`icon-cta-width=${m.iconCta.w}`);
      }
      if (vp.labels) {
        if (!m.labelled) fails.push('no-labelled-controls');
        if (m.labelless.length) fails.push(`wide-labels=${m.labelless.join(',')}`);
        if (m.truncated.length) fails.push(`wide-truncated=${m.truncated.join(',')}`);
      }
      if (m.gaps.some((g) => g < 4 || g > 10)) fails.push(`gaps=${m.gaps.join(',')}`);
      if (m.scroll.sw > m.scroll.cw + 1) fails.push(`bar-scroll=${m.scroll.sw}/${m.scroll.cw}`);
      if (m.moreRight > m.vw || m.lastRight > m.barRight + 1) fails.push(`clipped last=${m.lastRight} bar=${m.barRight}`);
      const tail = m.kidCls.slice(-2).join(',');
      if (screen.add && tail !== 'add,chip:more') fails.push(`right-tail=${tail}`);
      else if (!screen.add && m.moreLast !== true) fails.push(`more-not-last=${m.kidCls.join(',')}`);
      if (screen.bar === 'query' && vpName !== 'phone' && m.kidCls[0] !== 'search') fails.push(`first=${m.kidCls[0]}`);
      if (screen.bar === 'range' && vpName !== 'phone' && m.kidCls[0] !== 'presets') fails.push(`first=${m.kidCls[0]}`);
      if (vpName === 'phone') {
        if (m.kidCls.includes('tools') || m.kidCls.includes('legacy-slot')) fails.push(`phone-dom=${m.kidCls.join(',')}`);
        if (screen.bar === 'query' && m.kidCls[0] !== 'search') fails.push(`phone-first=${m.kidCls[0]}`);
        if (screen.bar === 'range' && !m.kidCls.includes('chip:filter')) fails.push(`phone-range=${m.kidCls.join(',')}`);
      }
      if (screen.summary && vpName !== 'phone' && !m.kidCls.includes('chip:summary')) fails.push('no-summary-chip');
      if (screen.summary && vpName === 'phone' && m.kidCls.includes('chip:summary')) fails.push('summary-not-folded');
      if (errs.length) fails.push(`errors(${errs.length})=${errs[0].slice(0, 60)}`);

      note(`TB ${screen.key}/${vpName}/${theme}`, !fails.length,
        fails.join(' ') || `${m.kidCls.join('>')} h=${m.heights[0]} r=${m.radius[0]}${vp.labels ? ` labels=${m.labelled}` : ''}`);
      if (fails.length || KEEP) await page.screenshot({ path: `${SHOTS}/tb-${screen.key}-${vpName}-${theme}.png` });
    }
    await ctx.close();
  }
}

const summaryProbe = () => ({
  stored: JSON.parse(localStorage.getItem('pos_summary') || '{}').sales,
  cards: document.querySelectorAll('.dsummary').length,
  chip: document.querySelectorAll('.qbar .dchip[data-tone="summary"]').length,
  sheet: !!document.querySelector('.dsheet .doption:has(.dmed[data-tone="summary"])'),
});

// persistence + the phone fold live in the chip's behaviour, not its geometry,
// so they get one dedicated probe each rather than riding on every screen.
{
  const { ctx, page, errs } = await newPage({ width: 1600, height: 900, theme: 'light' });
  errs.length = 0;
  await gotoKey(page, 'sales', 1600);
  let s = await page.evaluate(summaryProbe);
  const opened = s.chip === 1 && s.cards === 1 && s.stored === undefined;
  await page.locator('.qbar .dchip[data-tone="summary"]').click();
  await page.waitForTimeout(350);
  s = await page.evaluate(summaryProbe);
  const collapsed = s.chip === 1 && s.cards === 0 && s.stored === false;
  await gotoKey(page, 'menu', 1600);
  await gotoKey(page, 'sales', 1600);
  s = await page.evaluate(summaryProbe);
  const remembered = s.chip === 1 && s.cards === 0 && s.stored === false;
  note('TB summary-persist/wide/light', opened && collapsed && remembered && !errs.length,
    `${opened ? '' : 'open '} ${collapsed ? '' : 'collapse '} ${remembered ? '' : 'remember '}${errs[0] || ''}`.trim()
    || `chip=1 cards=${s.cards} stored=${s.stored}`);
  if (!(opened && collapsed && remembered) || KEEP) await page.screenshot({ path: `${SHOTS}/tb-summary-persist.png` });
  await ctx.close();
}
{
  const { ctx, page, errs } = await newPage({ width: 390, height: 844, theme: 'light' });
  errs.length = 0;
  await gotoKey(page, 'sales', 390);
  let s = await page.evaluate(summaryProbe);
  const folded = s.chip === 0 && s.cards === 1;
  await page.locator('.qbar .dchip[data-tone="more"]').click();
  await page.waitForTimeout(350);
  s = await page.evaluate(summaryProbe);
  const inSheet = s.sheet;
  const cards = s.cards;
  await page.locator('.dsheet .doption:has(.dmed[data-tone="summary"])').click();
  await page.waitForTimeout(400);
  s = await page.evaluate(summaryProbe);
  const toggled = !s.sheet && Math.abs(s.cards - cards) === 1 && s.stored === false;
  note('TB summary-fold/phone/light', folded && inSheet && toggled && !errs.length,
    `${folded ? '' : 'fold '}${inSheet ? '' : 'sheet-option '}${toggled ? '' : 'toggle '}${errs[0] || ''}`.trim()
    || `stored=${s.stored}`);
  if (!(folded && inSheet && toggled) || KEEP) await page.screenshot({ path: `${SHOTS}/tb-summary-fold.png` });
  await ctx.close();
}

await browser.close();
const bad = log.filter((l) => l.startsWith('FAIL')).length;
console.log(`\n=== TOOLBAR VERIFY: ${bad}/${log.length} failing ===`);
process.exit(bad ? 1 : 0);
