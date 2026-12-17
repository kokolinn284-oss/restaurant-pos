import { chromium } from 'playwright';
import fs from 'node:fs';

const APP = 'http://127.0.0.1:5173/';
const API = 'http://127.0.0.1:3000';
const PINS = { owner: '1234', cashier: '1111', waiter: '2222' };
const EXPECT = {
  owner: ['tables', 'kitchen', 'sales', 'expenses'],
  cashier: ['tables', 'kitchen', 'sales', 'dashboard'],
  waiter: ['tables', 'kitchen']
};
const LANGS = (process.env.BAR_LANGS || 'my,en,zh').split(',');
const BURMESE = /[၀-ၟ]/;
const FULL_DEVICES = [
  { name: 'Android Go 320x568', w: 320, h: 568 },
  { name: 'Samsung A05 360x800', w: 360, h: 800 },
  { name: 'iPhone SE3 375x667', w: 375, h: 667 },
  { name: 'iPhone 14 390x844', w: 390, h: 844 },
  { name: 'Pixel7/S23 393x851', w: 393, h: 851 },
  { name: 'Redmi Note13 412x915', w: 412, h: 915 },
  { name: 'iPhone 11 414x896', w: 414, h: 896 },
  { name: 'iPhone16PM 430x932', w: 430, h: 932 },
  { name: 'Landscape 844x390', w: 844, h: 390 },
  { name: 'iPad 9 768x1024', w: 768, h: 1024 },
  { name: 'iPad Air 820x1180', w: 820, h: 1180 }
];
const DEVICES = process.env.BAR_DEVICES
  ? process.env.BAR_DEVICES.split(',').map(s => { const [w, h] = s.split('x').map(Number); return { name: `${w}x${h}`, w, h }; })
  : FULL_DEVICES;
const ROLES = (process.env.BAR_ROLES || 'owner,cashier,waiter').split(',');
const SHOTS = 'data/verify-shots';
fs.mkdirSync(SHOTS, { recursive: true });

const sessions = {};
for (const [role, pin] of Object.entries(PINS)) {
  const r = await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin })
  });
  sessions[role] = await r.json();
}

const browser = await chromium.launch();
const rows = [];

for (const role of ROLES) {
  const ctx = await browser.newContext({
    viewport: { width: DEVICES[0].w, height: DEVICES[0].h }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'my-MM'
  });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.evaluate(s => localStorage.setItem('pos_auth', JSON.stringify(s)), sessions[role]);

  for (const lang of LANGS) {
    await page.evaluate(l => localStorage.setItem('pos_lang', l), lang);
    for (const d of DEVICES) {
      await page.setViewportSize({ width: d.w, height: d.h });
      errs.length = 0;
      await page.reload({ waitUntil: 'domcontentloaded' });
      const bar = page.locator('.bottom-nav');
      let fail = null;
      try {
        await bar.waitFor({ state: 'visible', timeout: 12000 });
      } catch {
        fail = 'bottom-nav not visible';
      }

      let info = { tiles: [], issues: [] };
      if (!fail) {
        info = await page.evaluate(() => {
          const items = [...document.querySelectorAll('.bottom-nav .bn-item')];
          const tiles = items.map(el => {
            const lbl = el.querySelector('.bl');
            const bi = el.querySelector('.bi');
            const r = el.getBoundingClientRect(), rb = bi.getBoundingClientRect();
            return {
              bn: el.dataset.bn,
              label: (lbl || el).textContent.trim(),
              h: Math.round(r.height), w: Math.round(r.width),
              iconH: Math.round(rb.height), iconW: Math.round(rb.width),
              labelClipped: lbl ? lbl.scrollWidth > lbl.clientWidth + 1 : false,
              labelW: lbl ? lbl.scrollWidth : 0, labelBox: lbl ? lbl.clientWidth : 0,
              badge: el.querySelector('.nav-count')?.textContent.trim() || null,
              aria: el.getAttribute('aria-label')
            };
          });
          const b = document.querySelector('.bottom-nav').getBoundingClientRect();
          return {
            tiles,
            barTop: Math.round(b.top), barH: Math.round(b.height),
            barLeft: Math.round(b.left), barRight: Math.round(innerWidth - b.right),
            hOverflow: document.documentElement.scrollWidth - innerWidth,
            vOverflow: document.documentElement.scrollHeight - innerHeight,
            actives: document.querySelectorAll('.bottom-nav .bn-item.active').length
          };
        });
        info.issues = info.issues || [];
        const keys = info.tiles.map(t => t.bn);
        const want = [...EXPECT[role], 'more'];
        if (keys.join(',') !== want.join(',')) info.issues.push(`tiles=[${keys}] want=[${want}]`);
        const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
        if (dup.length) info.issues.push(`dup data-bn: ${[...new Set(dup)]}`);
        const ar = info.tiles.map(t => t.aria);
        if (new Set(ar).size !== ar.length) info.issues.push(`dup aria: ${ar.join(',')}`);
        const small = info.tiles.filter(t => t.h < 44);
        if (small.length) info.issues.push(`tap<44px: ${small.map(t => t.bn + ':' + t.h)}`);
        const clip = info.tiles.filter(t => t.labelClipped);
        if (clip.length) info.issues.push(`label clipped: ${clip.map(t => `${t.bn}[${t.label}](${t.labelW}>${t.labelBox})`)}`);
        if (info.actives !== 1) info.issues.push(`activeCount=${info.actives}`);
        if (info.hOverflow > 0) info.issues.push(`h-overflow ${info.hOverflow}px`);
        if (info.barLeft < 4 || info.barRight < 4) info.issues.push(`bar edge ${info.barLeft}/${info.barRight}`);
        if (lang !== 'my') {
          const leaked = info.tiles.filter(t => BURMESE.test(t.label) || BURMESE.test(t.aria || ''));
          if (leaked.length) info.issues.push(`i18n leak (${lang}): ${leaked.map(t => `${t.bn}="${t.label}"`)}`);
        }
        const sales = info.tiles.find(t => t.bn === 'sales');
        if (EXPECT[role].includes('sales')) {
          if (!sales) info.issues.push('sales tile missing');
          else if (!/^\d+$/.test(sales.badge || '')) info.issues.push(`sales badge=${sales.badge}`);
        } else if (sales) info.issues.push('waiter shows sales tile');
      }

      const tapLog = [];
      if (!fail) {
        for (const bn of EXPECT[role]) {
          const before = errs.length;
          const sel = `.bottom-nav .bn-item[data-bn="${bn}"]`;
          const tappable = await page.locator(sel).tap({ timeout: 4000 })
            .then(() => true)
            .catch(() => page.locator(sel).click({ timeout: 4000 }).then(() => true).catch(() => false));
          await page.waitForTimeout(500);
          const st = await page.evaluate(k => {
            const el = document.querySelector(`.bottom-nav .bn-item[data-bn="${k}"]`);
            return {
              isActive: !!el?.classList.contains('active'),
              aria: el?.getAttribute('aria-current'),
              actives: document.querySelectorAll('.bottom-nav .bn-item.active').length
            };
          }, bn);
          tapLog.push(`${bn}:${st.isActive ? 'ok' : 'NO-ACTIVE'}/${st.actives}`);
          if (!tappable) info.issues.push(`${bn} tile not tappable`);
          if (!st.isActive) info.issues.push(`${bn} tap not active`);
          if (st.actives !== 1) info.issues.push(`${bn} tap activeCount=${st.actives}`);
          if (st.aria !== 'page') info.issues.push(`${bn} missing aria-current`);
          if (errs.length > before) info.issues.push(`${bn} tap error: ${errs[errs.length - 1]}`);
        }
        const moreOpen = await page.locator('.bottom-nav .bn-item[data-bn="more"]').tap({ timeout: 3000 })
          .then(() => true).catch(() => false);
        if (!moreOpen) info.issues.push('no tappable [data-bn=more] trigger');
        await page.waitForTimeout(500);
        const sheet = await page.evaluate(() => {
          const el = document.querySelector('[role="dialog"], [class*="sheet"]');
          const bar = document.querySelector('.bottom-nav');
          return {
            open: el ? { cls: el.className.slice(0, 32), buttons: el.querySelectorAll('button').length } : null,
            activesWhileOpen: document.querySelectorAll('.bottom-nav .bn-item.active').length,
            barBehindScrim: bar ? getComputedStyle(bar).zIndex : null
          };
        });
        if (!sheet.open) info.issues.push('menu sheet did not open');
        else if (sheet.open.buttons < 2) info.issues.push(`sheet only ${sheet.open.buttons} buttons`);
        if (sheet.activesWhileOpen > 1) info.issues.push(`sheet open activeCount=${sheet.activesWhileOpen}`);
        if (sheet.open) {
          await page.keyboard.press('Escape');
          await page.waitForTimeout(300);
        }
      }

      await page.screenshot({ path: `${SHOTS}/${role}-${lang}-${d.w}x${d.h}.png` });
      rows.push({
        role, lang, device: d.name, w: d.w, h: d.h, fail,
        tiles: info.tiles.map(t => `${t.bn}:${t.label}${t.badge ? '#' + t.badge : ''}`).join('|'),
        barH: info.barH, minTileH: Math.min(...(info.tiles.map(t => t.h).concat([999]))),
        hOverflow: info.hOverflow, issues: info.issues || [], errors: errs.slice(0, 3), taps: tapLog.join(' ')
      });
      const r = rows[rows.length - 1];
      console.log(`${r.fail || r.issues.length || r.errors.length ? 'FAIL' : 'pass'} ${r.role} ${r.lang} ${r.w}x${r.h}${r.issues.length ? ' :: ' + r.issues.join(' ; ') : ''}${r.errors.length ? ' :: JS ' + r.errors[0] : ''}`);
    }
  }
  await ctx.close();
}
await browser.close();

console.log(`\n=== MOBILE BOTTOM BAR MATRIX (${ROLES.join('/')} x ${LANGS.join('/')} x ${DEVICES.length} devices) ===`);
const fails = rows.filter(r => r.fail || r.issues.length || r.errors.length);
const sample = rows.find(r => r.role === 'cashier' && r.lang === 'my' && r.w === 390);
console.log(`checked ${rows.length} combos, ${fails.length} failing`);
if (sample) console.log(`cashier/my/390 tiles: ${sample.tiles}  barH=${sample.barH} minTile=${sample.minTileH} taps=${sample.taps}`);
fs.writeFileSync(process.env.BAR_OUT || 'scripts/.verify-matrix.json', JSON.stringify(rows, null, 1));
