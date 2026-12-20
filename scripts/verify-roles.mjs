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
async function newPage({ width, height, role = 'owner', lang = 'my', theme = 'light', groups = null }) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 1 });
  const auth = sessions[role];
  await ctx.addInitScript(({ auth, lang, theme, groups }) => {
    localStorage.setItem('pos_auth', JSON.stringify(auth));
    localStorage.setItem('pos_lang', lang);
    localStorage.setItem('pos_theme', theme);
    if (groups) localStorage.setItem('pos_nav_groups', JSON.stringify(groups));
  }, { auth, lang, theme, groups });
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
const ALL_OPEN = { work: true, menu_cust: true, stock: true, books: true, system: true };
async function sidebarKeys(page) {
  return page.evaluate(() => [...document.querySelectorAll('.sidebar .nav-btn[data-nav]')].map(b => b.dataset.nav));
}
async function openDesktopKey(page, key) {
  const sub = page.locator(`.sidebar .nav-sub-btn[data-nav="${key}"]`);
  if (await sub.count()) { await sub.first().click(); await page.waitForTimeout(400); return; }
  const btn = page.locator(`.sidebar .nav-btn[data-nav="${key}"]`);
  if (await btn.count()) { await btn.first().click(); await page.waitForTimeout(400); return; }
  await page.locator('.sidebar .nav-btn[data-nav="settings"]').click();
  await page.waitForSelector(`.sidebar .nav-sub-btn[data-nav="${key}"]`);
  await page.locator(`.sidebar .nav-sub-btn[data-nav="${key}"]`).click();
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
  const activeSub = document.querySelector('.sidebar .nav-sub-btn.active .nav-sub-label');
  return {
    h2: txt(document.querySelector('main h2')),
    ptFull: txt(document.querySelector('.pt-full')),
    label: txt(activeSub) || txt(active)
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
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, groups: ALL_OPEN });
    const desk = await page.evaluate(() => {
      const c = getComputedStyle(document.querySelector('.content'));
      return { max: c.maxWidth, pl: c.paddingLeft, over: document.documentElement.scrollWidth - innerWidth };
    });
    note('desktop .content is full width (max-width: none)', desk.max === 'none' && desk.over <= 0, JSON.stringify(desk));
    note('desktop console clean (shell)', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();

    const p2 = await newPage({ width: 390, height: 844, groups: ALL_OPEN });
    const phone = await p2.page.evaluate(() => {
      const c = getComputedStyle(document.querySelector('.content'));
      return { pl: c.paddingLeft, pr: c.paddingRight, over: document.documentElement.scrollWidth - innerWidth };
    });
    note('phone .content keeps 2px side bleed', phone.pl === '2px' && phone.pr === '2px', JSON.stringify(phone));
    note('phone has zero horizontal overflow', phone.over <= 0, `over=${phone.over}`);
    note('phone console clean (shell)', p2.errs.length === 0, p2.errs.slice(0, 2).join(' ; '));
    await p2.ctx.close();
  }

  // ---------- 2. collapsible sidebar groups ----------
  {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800 });
    const caps = await page.evaluate(() => [...document.querySelectorAll('.sidebar .nav-cap-btn')].map(b => ({
      title: (b.textContent || '').trim(), expanded: b.getAttribute('aria-expanded')
    })));
    const keysDefault = await sidebarKeys(page);
    note('collapsible groups render 3 toggle headers', caps.length === 3, JSON.stringify(caps.map(c => c.title)));
    note('stock & books start collapsed', caps.filter(c => c.expanded === 'false').length === 2,
      JSON.stringify(caps.map(c => `${c.title}:${c.expanded}`)));
    note('collapsed groups hide owner-only pages', !keysDefault.includes('reports') && !keysDefault.includes('inventory'),
      keysDefault.join(','));
    await page.locator('.sidebar .nav-cap-btn').nth(1).click();
    await page.waitForTimeout(250);
    const afterOpen = await sidebarKeys(page);
    note('expanding stock reveals its pages', afterOpen.includes('inventory') && afterOpen.includes('stock-moves'),
      afterOpen.join(','));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.app');
    await page.waitForTimeout(400);
    const persisted = await page.evaluate(() => JSON.parse(localStorage.getItem('pos_nav_groups') || '{}'));
    note('group state persists across reload', persisted.stock === true, JSON.stringify(persisted));
    note('console clean (collapsible sidebar)', errs.length === 0, errs.slice(0, 2).join(' ; '));
    await ctx.close();
  }

  // ---------- 3. renamed nav labels in all three languages ----------
  for (const lang of ['my', 'en', 'zh']) {
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, lang, groups: ALL_OPEN });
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
        const { ctx, page, errs } = await newPage({ ...vp, lang, theme, groups: ALL_OPEN });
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
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, groups: ALL_OPEN });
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

    const cCtx = await newPage({ width: 1280, height: 800, role: 'cashier', groups: ALL_OPEN });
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
    const sCtx = await newPage({ width: 1280, height: 800, role: 'cashier', groups: ALL_OPEN });
    await openDesktopKey(sCtx.page, 'settings');
    const flyout = await sCtx.page.evaluate(() => [...document.querySelectorAll('.sidebar .nav-sub-btn[data-nav]')].map(b => b.dataset.nav));
    note('cashier with settings.view hides owner-only sub-pages',
      flyout.length > 0 && !flyout.includes('settings-roles') && !flyout.includes('settings-staff'), flyout.join(','));
    note('cashier settings flyout console clean', sCtx.errs.length === 0, sCtx.errs.slice(0, 2).join(' ; '));
    await sCtx.ctx.close();

    // reset defaults from the screen
    const rCtx = await newPage({ width: 1280, height: 800, groups: ALL_OPEN });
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
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, groups: ALL_OPEN });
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
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, groups: ALL_OPEN });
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
      const { ctx, page, errs } = await newPage({ width: 1280, height: 800, theme, groups: ALL_OPEN });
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
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, groups: ALL_OPEN });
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
    const { ctx, page, errs } = await newPage({ width: 1280, height: 800, groups: ALL_OPEN });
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
      const r = await newPage({ width: 1280, height: 800, theme, groups: ALL_OPEN });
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
