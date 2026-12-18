import { chromium } from 'playwright';

const APP = process.env.OV_APP || 'http://127.0.0.1:5173/';
const API = process.env.OV_API || 'http://127.0.0.1:3000';
const PINS = { owner: '1234', cashier: '1111', waiter: '2222' };
const WIDTHS = (process.env.OV_WIDTHS || '320x568,390x844').split(',').map(s => { const [w, h] = s.split('x').map(Number); return { w, h }; });
const SHOTS = 'data/verify-shots';
const log = [];
const note = (t, ok, d = '') => { const line = `${ok ? 'PASS' : 'FAIL'} ${t}${d ? ' :: ' + d : ''}`; log.push(line); console.log(line); };

const sessions = {};
for (const [role, pin] of Object.entries(PINS)) {
  sessions[role] = await (await fetch(`${API}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) })).json();
}

const browser = await chromium.launch();
for (const role of (process.env.OV_ROLES || 'owner,cashier,waiter').split(',')) {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'my-MM' });
  const page = await ctx.newPage();
  page.setDefaultTimeout(6000);
  const errs = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push('console: ' + m.text()); });
  await page.goto(APP, { waitUntil: 'domcontentloaded' });
  await page.evaluate(s => localStorage.setItem('pos_auth', JSON.stringify(s)), sessions[role]);
  await page.evaluate(() => localStorage.setItem('pos_lang', 'my'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.bottom-nav', { timeout: 12000 });
  // the auto "Shift ဖွင့်" prompt on a shop with no open shift blocks every tap
  await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2500 }).catch(() => {});
  await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 2000 }).catch(() => {});

  // the sheet is the single source of truth for what this role can open
  await page.locator('.bottom-nav .bn-item[data-bn="more"][aria-haspopup="dialog"]').tap();
  await page.waitForTimeout(500);
  const keys = await page.evaluate(() => [...document.querySelectorAll('.ms-tile[data-ms]')].map(b => b.dataset.ms));
  // an empty list means the sheet moved: never let the sweep pass by checking nothing
  if (!keys.length) {
    note(`NAV ${role} sheet tiles`, false, 'no .ms-tile[data-ms] found — nothing would be checked');
    await ctx.close();
    continue;
  }
  note(`NAV ${role} sheet tiles`, true, keys.join(','));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(300);

  for (const { w, h } of WIDTHS) {
    await page.setViewportSize({ width: w, height: h });
    for (const key of keys) {
      errs.length = 0;
      await page.locator('.bottom-nav .bn-item[data-bn="more"][aria-haspopup="dialog"]').tap({ timeout: 4000 }).catch(() => { });
      await page.waitForTimeout(350);
      const opened = await page.locator(`.ms-tile[data-ms="${key}"]`).tap({ timeout: 4000 }).then(() => true).catch(() => false);
      await page.waitForTimeout(900);
      if (!opened) { note(`OV ${role}/${key} @${w}`, false, 'sheet tile not found'); continue; }
      const s = await page.evaluate(() => {
        const vw = innerWidth;
        const over = document.documentElement.scrollWidth - vw;
        const mainEl = document.querySelector('main');
        // a Latin parenthetical beside Burmese heading text is an untranslated gloss
        const heads = [...document.querySelectorAll('main h2, main h3')].map(h => h.textContent.trim());
        const gloss = heads.filter(h => {
          const m = h.match(/[\u{1000}-\u{105F}].*?\(\s*([A-Za-z][A-Za-z /+@-]{1,24})\s*\)/u);
          return !!m;
        }).slice(0, 2);
        let worst = null;
        if (over > 0) {
          for (const el of document.querySelectorAll('main *, .bottom-nav, header *')) {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height) continue;
            let clipped = false;
            for (let p = el.parentElement; p; p = p.parentElement) {
              if (/auto|scroll|hidden/.test(getComputedStyle(p).overflowX)) { clipped = true; break; }
            }
            if (clipped) continue;
            if (!worst || r.right > worst.right) {
              worst = {
                right: Math.round(r.right), tag: el.tagName.toLowerCase(),
                cls: (el.className || '').toString().slice(0, 34), sw: el.scrollWidth, cw: el.clientWidth,
                text: (el.textContent || '').trim().slice(0, 22)
              };
            }
          }
        }
        // Some screens title themselves in the toolbar, not an h2/h3, so judge the
        // screen by rendered text: an empty shell must never pass as "no overflow".
        return {
          over, gloss, worst,
          mainLen: (mainEl?.innerText || '').trim().length,
          // a deliberate "no permission / no data" panel is a rendered screen, not a blank one
          empty: !!mainEl?.querySelector('.empty'),
          h2: document.querySelector('main h2, main h3, main .toolbar-title')?.textContent.trim().slice(0, 26)
        };
      });
      note(`OV ${role}/${key} @${w}`, s.over <= 0 && !s.gloss.length && !errs.length && (s.mainLen >= 120 || s.empty), `over=${s.over}px len=${s.mainLen}${s.empty && s.mainLen < 120 ? ' denied/empty-panel' : ''}${s.mainLen < 120 && !s.empty ? ' BLANK-SCREEN' : ''} head="${s.h2}"${s.gloss.length ? ` latin-gloss=${JSON.stringify(s.gloss)}` : ''}${s.worst ? ` worst=${s.worst.tag}.${s.worst.cls}[R${s.worst.right} sw${s.worst.sw}/cw${s.worst.cw}] "${s.worst.text}"` : ''}${errs.length ? ` JS:${errs[0].slice(0, 60)}` : ''}`);
      if (s.over > 0) await page.screenshot({ path: `${SHOTS}/ov-${role}-${key}-${w}.png` });
    }
  }
  await ctx.close();
}
await browser.close();
const bad = log.filter(l => l.startsWith('FAIL')).length;
console.log(`\n=== OVERFLOW SWEEP: ${bad}/${log.length} failing ===`);
process.exit(bad ? 1 : 0);
