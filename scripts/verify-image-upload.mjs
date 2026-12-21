/* UI verification for dish-photo uploads: browser-side compression before POST /api/upload,
   no silent Base64 fallback, the Web URL preview staying inside the modal, and the
   img-src CSP that lets https:// dish images render.
   Runs against its own throwaway server + seeded temp POS_DATA_DIR, like smoke.mjs,
   and drives the built dist/ the same way the release gates do.

     node scripts/verify-image-upload.mjs
*/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-ui-img-'));
const dataDir = path.join(tmp, 'data');
const backupDir = path.join(tmp, 'backups');
const port = 4600 + Math.floor(Math.random() * 120);
const base = `http://127.0.0.1:${port}`;
const SHOTS = 'data/verify-shots';
const MY_RE = /[\u1000-\u109F]/;
const UPLOAD_URL_RE = /^\/uploads\/img_\d+_[0-9a-f]{8}\.(webp|jpe?g|png)$/;

const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), POS_DATA_DIR: dataDir, POS_BACKUP_DIR: backupDir },
  stdio: ['ignore', 'pipe', 'pipe']
});
let serverLog = '';
server.stdout.on('data', d => { serverLog += d; });
server.stderr.on('data', d => { serverLog += d; });

const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const log = [];
const note = (t, ok, d = '') => { const line = `${ok ? 'PASS' : 'FAIL'} ${t}${d ? ' :: ' + d : ''}`; log.push(line); console.log(line); };
const assert = (cond, message) => { if (!cond) throw new Error(message); };

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {}
    await sleep(200);
  }
  throw new Error(`Server did not start.\n${serverLog}`);
}

async function req(p, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = {};
  try { data = await res.json(); } catch {}
  return { status: res.status, data };
}

/* A flat colour PNG compresses to a few KB and would not exercise the size gate,
   so the source is filled with high-entropy blocks like a real photo. */
async function genPng(page, w, h, blocks) {
  const dataUrl = await page.evaluate(([w, h, blocks]) => {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const x = c.getContext('2d');
    const g = x.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#3b6ea5');
    g.addColorStop(0.5, '#d9a066');
    g.addColorStop(1, '#2f7d5b');
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    for (let i = 0; i < blocks; i++) {
      x.fillStyle = `hsl(${(i * 47) % 360} ${(40 + i % 55)}% ${(18 + (i * 7) % 64)}%)`;
      x.fillRect((i * 131) % w, (i * 271) % h, 3 + (i % 9), 3 + ((i * 5) % 11));
    }
    x.strokeStyle = 'rgba(255,255,255,.55)';
    for (let i = 0; i < 60; i++) {
      x.beginPath();
      x.moveTo((i * 97) % w, (i * 53) % h);
      x.lineTo((i * 173) % w, (i * 211) % h);
      x.stroke();
    }
    return c.toDataURL('image/png');
  }, [w, h, blocks]);
  const file = path.join(tmp, `src-${w}x${h}.png`);
  fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64'));
  return file;
}

try {
  await waitForServer();
  const login = await req('/api/auth/login', { method: 'POST', body: { pin: '1234' } });
  assert(login.status === 200 && login.data.token, 'owner login failed');
  const owner = login.data;

  // ---- CSP headers (no browser needed) ----
  const doc = await fetch(base + '/');
  const docCsp = doc.headers.get('content-security-policy') || '';
  note('document CSP allows https images', docCsp.includes("img-src 'self' data: blob: https:"), docCsp.slice(0, 150));
  note('document CSP keeps the other directives', /script-src 'self' 'unsafe-inline'/.test(docCsp)
    && docCsp.includes("object-src 'none'") && docCsp.includes("frame-ancestors 'none'"), docCsp.slice(0, 150));
  const up = await fetch(base + '/uploads/does-not-exist.png');
  const upCsp = up.headers.get('content-security-policy') || '';
  note('/uploads keeps its stricter CSP', upCsp.includes("img-src 'self'") && !upCsp.includes('https:'), upCsp);
  assert(up.status === 404, 'missing upload must 404, not fall through to the SPA');

  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10000);
  const errs = [];
  const cspViolations = [];
  page.on('pageerror', e => errs.push('pageerror: ' + e.message));
  page.on('console', m => {
    if (m.type() === 'error') {
      errs.push('console: ' + m.text());
      if (/Refused to load|Content Security Policy/i.test(m.text())) cspViolations.push(m.text());
    }
  });
  fs.mkdirSync(SHOTS, { recursive: true });

  await page.goto(base + '/', { waitUntil: 'domcontentloaded' });
  const bigPng = await genPng(page, 1400, 1100, 9000);
  const smallPng = await genPng(page, 400, 300, 900);
  const bigBytes = fs.statSync(bigPng).size;
  note('generated source photo is big enough to matter', bigBytes > 300_000, `${Math.round(bigBytes / 1024)} KB at 1400x1100`);
  assert(fs.statSync(smallPng).size > 2_000, 'generated small PNG is empty');

  await page.evaluate(s => localStorage.setItem('pos_auth', JSON.stringify(s)), owner);
  await page.evaluate(() => { localStorage.setItem('pos_lang', 'my'); localStorage.setItem('pos_theme', 'light'); });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.bottom-nav', { state: 'attached' });

  const dismissOverlays = async () => {
    await page.waitForSelector('.overlay [aria-label="close"]', { timeout: 2000 }).catch(() => {});
    while (await page.locator('.overlay [aria-label="close"]').count()) {
      await page.locator('.overlay [aria-label="close"]').first().click({ timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(250);
    }
  };
  const picker = () => page.locator('.overlay').last();
  const tabTo = async (i) => { await picker().locator('.tabs .tab').nth(i).tap(); await page.waitForTimeout(120); };
  const fileInput = () => picker().locator('.upload-dropzone input[type=file]');

  const gotoMenu = async () => {
    await dismissOverlays();
    // The sidebar exists in the DOM below 981px but sits off-canvas, so branch on width.
    if (page.viewportSize().width >= 981) {
      const cap = page.locator('#nav-group-menu_cust > .nav-cap-btn');
      if (await cap.getAttribute('aria-expanded') !== 'true') await cap.click();
      await page.waitForSelector('.sidebar .nav-btn[data-nav="menu"]');
      await page.locator('.sidebar .nav-btn[data-nav="menu"]').first().click();
    } else {
      await page.locator('.bottom-nav .bn-item[data-bn="more"][aria-haspopup="dialog"]').tap();
      await page.waitForSelector('.ms-tile[data-ms="menu"]');
      await page.locator('.ms-tile[data-ms="menu"]').tap();
    }
    await page.waitForSelector('.dish-card-media');
  };

  const openPicker = async () => {
    await gotoMenu();
    await page.locator('.dish-card-media').first().tap();
    await page.waitForSelector('.dish-image-info');
    await page.locator('.dish-image-info .btn').first().tap();
    await page.waitForSelector('.preset-grid');
  };

  // ---- compressed upload through the picker ----
  await openPicker();
  note('picker tabs rendered', (await picker().locator('.tabs .tab').count()) === 3);
  await tabTo(1);
  note('upload tab shows dropzone', await picker().locator('.upload-dropzone').isVisible());

  let posted = null;
  let uploadRes = null;
  page.on('request', (rq) => {
    if (!rq.url().endsWith('/api/upload') || rq.method() !== 'POST') return;
    let body = {};
    try { body = JSON.parse(rq.postData() || '{}'); } catch {}
    const data = String(body.data || '');
    const b64 = data.slice(data.indexOf(',') + 1);
    posted = { mime: data.slice(5, data.indexOf(';')), bytes: Buffer.from(b64, 'base64').length, data };
  });
  page.on('response', async (rs) => {
    if (!rs.url().endsWith('/api/upload')) return;
    try { uploadRes = await rs.json(); } catch {}
  });

  await fileInput().setInputFiles(bigPng);
  await page.waitForSelector('.upload-dropzone', { state: 'detached', timeout: 20000 });
  note('compressed upload closes the picker', true);
  assert(posted, 'no POST /api/upload was made');
  note('posted a compressed webp/jpeg, not the source png', posted.mime === 'image/webp' || posted.mime === 'image/jpeg', `mime=${posted.mime}`);
  note('compressed payload < 220 KB', posted.bytes < 220_000, `${Math.round(posted.bytes / 1024)} KB decoded vs ${Math.round(bigBytes / 1024)} KB source`);
  note('payload really shrank', posted.bytes * 0.75 < bigBytes / 4, `${Math.round((1 - (posted.bytes * 0.75) / bigBytes) * 100)}% smaller`);

  const uploaded = (uploadRes && uploadRes.url) || '';
  note('server returned /uploads/img_*', UPLOAD_URL_RE.test(uploaded), uploaded);
  const previewSrc = await page.locator('.dish-modal-img').getAttribute('src');
  note('edit.image is the uploaded path, not a data URI', previewSrc === uploaded && !previewSrc.startsWith('data:'), previewSrc);

  const servedImg = await fetch(base + uploaded);
  const servedType = servedImg.headers.get('content-type') || '';
  note('uploaded file served as an image', servedImg.status === 200 && /^image\/(webp|jpeg|png)$/.test(servedType), `${servedImg.status} ${servedType}`);
  const dims = await page.evaluate(async (u) => {
    const im = new Image();
    im.src = u;
    await im.decode();
    return { w: im.naturalWidth, h: im.naturalHeight };
  }, uploaded);
  note('longest edge <= 800', Math.max(dims.w, dims.h) <= 800, `${dims.w}x${dims.h}`);
  note('image was downscaled from 1400x1100', dims.w < 1400 && dims.h < 1100, `${dims.w}x${dims.h}`);

  // ---- persisted through PATCH /api/items/:id and rendered on the card ----
  await page.locator('.modal-foot .btn:not(.ghost)').first().tap();
  await page.waitForSelector('.dish-image-info', { state: 'detached' });
  const saved = await req('/api/bootstrap', { token: owner.token });
  const savedItem = saved.data.items.find(i => i.image === uploaded);
  note('PATCH stored the /uploads path', !!savedItem && !savedItem.image.startsWith('data:'), savedItem ? `item ${savedItem.id} ${savedItem.name}` : 'no item carries the new image');
  assert(savedItem, 'item image was not saved');
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.bottom-nav', { state: 'attached' });
  await gotoMenu();
  const cardSrc = await page.locator(`.dish-card-media img[src="${uploaded}"]`).count();
  note('menu card renders the uploaded photo after reload', cardSrc === 1, `matches=${cardSrc}`);

  // ---- no upscale: a 400x300 source stays 400x300 ----
  await openPicker();
  await tabTo(1);
  posted = null; uploadRes = null;
  await fileInput().setInputFiles(smallPng);
  await page.waitForSelector('.upload-dropzone', { state: 'detached', timeout: 20000 });
  const smallUploaded = (uploadRes && uploadRes.url) || '';
  note('small upload still returns /uploads path', UPLOAD_URL_RE.test(smallUploaded), smallUploaded);
  if (UPLOAD_URL_RE.test(smallUploaded)) {
    const smallDims = await page.evaluate(async (u) => {
      const im = new Image();
      im.src = u;
      await im.decode();
      return { w: im.naturalWidth, h: im.naturalHeight };
    }, smallUploaded);
    note('never upscales a smaller image', smallDims.w === 400 && smallDims.h === 300, `${smallDims.w}x${smallDims.h}`);
  }
  await page.locator('.modal-foot .btn.ghost').first().tap();
  await page.waitForSelector('.dish-image-info', { state: 'detached' });

  // ---- server 500: error surfaced, modal stays open, no raw Base64 saved ----
  errs.length = 0;
  await page.route('**/api/upload', r => r.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'simulated failure' }) }));
  await openPicker();
  await tabTo(1);
  const srcBeforeFail = await page.locator('.dish-modal-img').getAttribute('src');
  posted = null;
  await fileInput().setInputFiles(bigPng);
  await page.waitForSelector('.upload-error', { timeout: 15000 });
  note('upload failure keeps the picker open', await picker().locator('.upload-dropzone').isVisible());
  note('upload failure keeps the parent edit modal open', (await page.locator('.overlay').count()) >= 2, `overlays=${await page.locator('.overlay').count()}`);
  const errText = (await picker().locator('.upload-error').innerText()).trim();
  note('inline upload error is localized (my)', errText.includes('တင်') && !/undefined/.test(errText), errText);
  const toastText = (await page.locator('.toast').innerText().catch(() => '')).trim();
  note('failure toast shown', toastText.length > 0, toastText);
  const srcAfterFail = await page.locator('.dish-modal-img').getAttribute('src');
  note('no raw Base64 written into edit.image', !srcAfterFail.startsWith('data:') && srcAfterFail === srcBeforeFail, srcAfterFail.slice(0, 48));
  await picker().locator('.modal-foot .btn.ghost').tap();
  await page.waitForSelector('.upload-dropzone', { state: 'detached' });
  await page.unroute('**/api/upload');

  // ---- offline abort in EN: localized copy, zero Burmese leakage ----
  await page.evaluate(() => localStorage.setItem('pos_lang', 'en'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.bottom-nav', { state: 'attached' });
  await page.route('**/api/upload', r => r.abort());
  await openPicker();
  await tabTo(1);
  posted = null;
  await fileInput().setInputFiles(bigPng);
  await page.waitForSelector('.upload-error', { timeout: 15000 });
  const enErr = (await picker().locator('.upload-error').innerText()).trim();
  note('offline upload message in EN', /offline/i.test(enErr) && !MY_RE.test(enErr), enErr);
  const enToast = (await page.locator('.toast').innerText().catch(() => '')).trim();
  note('no Burmese leak in EN toast', !MY_RE.test(enToast), enToast);
  note('offline upload still keeps the picker open', await picker().locator('.upload-dropzone').isVisible());
  await picker().locator('.modal-foot .btn.ghost').tap();
  await page.waitForSelector('.upload-dropzone', { state: 'detached' });
  await page.unroute('**/api/upload');

  // ---- Web URL tab: invalid, valid, and invalid -> valid recovery ----
  await page.evaluate(() => localStorage.setItem('pos_lang', 'my'));
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.bottom-nav', { state: 'attached' });
  await openPicker();
  await tabTo(2);
  const urlBox = picker().locator('.stack.gap-12 input[type=url]');
  const confirmBtn = picker().locator('.stack.gap-12 > .btn').last();
  const seededImg = saved.data.items.find(i => (i.image || '').startsWith('/menu/'));
  assert(seededImg, 'no seeded /menu image available to preview');
  const sameOriginImg = base + seededImg.image;

  await urlBox.fill('ht!tp://nope');
  await page.waitForTimeout(200);
  note('invalid URL shows inline error', await picker().locator('.url-error').isVisible());
  note('invalid URL disables Confirm', await confirmBtn.isDisabled());
  note('invalid URL hides the preview', (await picker().locator('.url-preview img').count()) === 0);

  errs.length = 0;
  await urlBox.fill(sameOriginImg);
  await picker().locator('.url-preview img').waitFor({ timeout: 8000 });
  const prevBox = await picker().locator('.url-preview img').boundingBox();
  note('valid URL renders a compact preview', !!prevBox && prevBox.height <= 161 && prevBox.width <= 720, prevBox ? `${Math.round(prevBox.width)}x${Math.round(prevBox.height)}` : 'no box');
  const urlConfirmBox = await confirmBtn.boundingBox();
  note('Confirm visible with preview open', !!urlConfirmBox && urlConfirmBox.y + urlConfirmBox.height <= 844 + 1, urlConfirmBox ? `y=${Math.round(urlConfirmBox.y)} h=${Math.round(urlConfirmBox.height)}` : 'no box');
  note('Confirm enabled for a valid URL', await confirmBtn.isEnabled());
  const urlCss = await page.evaluate(() => {
    const el = document.querySelector('.url-preview img');
    const cs = getComputedStyle(el);
    return { maxHeight: cs.maxHeight, objectFit: cs.objectFit, radius: cs.borderTopLeftRadius };
  });
  const capped = parseInt(urlCss.maxHeight, 10);
  note('.url-preview img CSS applied', capped > 0 && capped <= 160 && urlCss.objectFit === 'contain' && urlCss.radius !== '0px', JSON.stringify(urlCss));

  cspViolations.length = 0;
  await page.route('https://dead.test/**', r => r.abort());
  await urlBox.fill('https://dead.test/dish.png');
  await page.waitForSelector('.url-preview-note', { timeout: 8000 });
  const deadNote = (await picker().locator('.url-preview-note').innerText()).trim();
  const deadImgs = await picker().locator('.url-preview img').count();
  note('dead URL replaces the blank image with a note', deadImgs === 0 && deadNote.length > 0, `imgs=${deadImgs} note="${deadNote}"`);
  note('https image reaches the network (not CSP-blocked)', cspViolations.length === 0, cspViolations[0] || '');
  await page.unroute('https://dead.test/**');

  await urlBox.fill(sameOriginImg);
  await picker().locator('.url-preview img').waitFor({ timeout: 8000 });
  note('preview recovers after an invalid URL (no permanent display:none)', await picker().locator('.url-preview img').isVisible());

  await confirmBtn.tap();
  await page.waitForSelector('.upload-dropzone', { state: 'detached' });
  const urlSaved = await page.locator('.dish-modal-img').getAttribute('src');
  note('URL confirm stores the typed URL', urlSaved === sameOriginImg, urlSaved);
  await page.locator('.modal-foot .btn.ghost').first().tap();
  await page.waitForSelector('.dish-image-info', { state: 'detached' });

  // ---- sweep: 3 languages x 2 themes x 3 viewports, picker fully usable ----
  const expectConfirmText = { my: 'အတည်ပြုမည်', en: 'Confirm', zh: '确认' };
  for (const lang of ['my', 'en', 'zh']) {
    for (const theme of ['light', 'dark']) {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(([l, th]) => { localStorage.setItem('pos_lang', l); localStorage.setItem('pos_theme', th); }, [lang, theme]);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.bottom-nav', { state: 'attached' });
      await page.waitForFunction(l => document.documentElement.lang === l, lang, { timeout: 6000 }).catch(() => {});
      await page.waitForFunction(th => document.documentElement.dataset.theme === th, theme, { timeout: 6000 }).catch(() => {});
      await openPicker();
      await tabTo(2);
      await urlBox.fill(sameOriginImg);
      await picker().locator('.url-preview img').waitFor({ timeout: 8000 }).catch(() => {});
      errs.length = 0;
      cspViolations.length = 0;
      for (const [w, h] of [[320, 568], [390, 844], [1280, 800]]) {
        await page.setViewportSize({ width: w, height: h });
        await page.waitForTimeout(250);
        const geo = await page.evaluate(() => {
          const ov = [...document.querySelectorAll('.overlay')].pop();
          const body = ov.querySelector('.modal-body');
          const tabs = [...ov.querySelectorAll('.tabs .tab')].map(el => el.getBoundingClientRect());
          const cbtn = ov.querySelector('.stack.gap-12 > .btn:last-of-type');
          const img = ov.querySelector('.url-preview img');
          return {
            over: document.documentElement.scrollWidth - window.innerWidth,
            tabs: tabs.map(r => ({ l: Math.round(r.left), r: Math.round(r.right) })),
            confirm: cbtn ? cbtn.getBoundingClientRect().toJSON() : null,
            confirmText: cbtn ? cbtn.innerText.trim() : '',
            img: img ? img.getBoundingClientRect().toJSON() : null,
            scrollH: body ? body.scrollHeight - body.clientHeight : 0,
            scrollX: body ? body.scrollWidth - body.clientWidth : 0,
            bodyRight: body ? Math.round(body.getBoundingClientRect().right) : w
          };
        });
        const cb = geo.confirm;
        const confirmVisible = !!cb && cb.y >= 0 && cb.y + cb.height <= h + 1;
        const tabsFit = geo.tabs.length === 3 && geo.tabs.every(td => td.l >= 0 && td.r <= w + 1);
        const previewFits = !geo.img || (geo.img.height <= 161 && geo.img.right <= w + 1 && geo.img.left >= 0);
        const labelOk = geo.confirmText === expectConfirmText[lang];
        // A tab strip that scrolls sideways would hide a tab behind the edge of the modal.
        const noSideScroll = geo.scrollX <= 1 && geo.tabs.every(td => td.r <= geo.bodyRight + 1);
        const ok = geo.over <= 0 && noSideScroll && confirmVisible && tabsFit && previewFits && labelOk
          && errs.length === 0 && cspViolations.length === 0;
        note(`IMG picker ${lang}/${theme} @${w}x${h}`, ok,
          `over=${geo.over}px sideScroll=${geo.scrollX}px confirm=${confirmVisible}(${cb ? Math.round(cb.y) + '+' + Math.round(cb.height) : 'none'}) tabsFit=${tabsFit}${JSON.stringify(geo.tabs)} preview=${previewFits} "${geo.confirmText}" label=${labelOk}${geo.scrollH ? ` bodyScroll=${geo.scrollH}` : ''}${errs.length ? ` JS:${errs[0].slice(0, 60)}` : ''}${cspViolations.length ? ' CSP-BLOCK' : ''}`);
        if (!ok) await page.screenshot({ path: `${SHOTS}/img-upload-${lang}-${theme}-${w}.png` }).catch(() => {});
      }
      await picker().locator('.modal-foot .btn.ghost').tap();
      await page.waitForSelector('.upload-dropzone, .preset-grid', { state: 'detached' }).catch(() => {});
      await page.locator('.modal-foot .btn.ghost').first().tap().catch(() => {});
      await page.waitForSelector('.dish-image-info', { state: 'detached' }).catch(() => {});
    }
  }

  await browser.close();
} catch (e) {
  console.error('IMG-UPLOAD VERIFY FAILED:', e.message);
  if (serverLog) console.error(serverLog.slice(-600));
  process.exitCode = 1;
} finally {
  server.kill();
  await sleep(400);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
}

const bad = log.filter(l => l.startsWith('FAIL')).length;
console.log(`\n=== IMG UPLOAD VERIFY: ${bad}/${log.length} failing ===`);
process.exit(bad ? 1 : 0);
