/* End-to-end proof for the PWA install-icon self-heal that Settings > Shop runs when a
   logo exists but the square PNGs were never generated (the pre-branding-feature state on
   the live till). It boots a throwaway API (isolated POS_DATA_DIR, never touches live
   data) plus the vite dev server so it can import the REAL makePwaIcons, feeds it the
   Boss's actual logo webp (or a generated fallback), POSTs the produced PNGs to
   /api/settings/pwa-icons, and asserts the icon files serve 200 image/png and the
   manifest flips from the default icon to the cache-busted logo icons.

   Usage:
     node scripts/verify-pwa-icon.mjs [path/to/logo.webp]
     PI_KEEP=1 node scripts/verify-pwa-icon.mjs   (keep temp dir + print paths)

   Requires `npm run build` NOT needed here (uses vite dev), but Playwright must be
   installed (devDependency). Exits non-zero on any failure.
*/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { chromium } from 'playwright';

const root = path.resolve(import.meta.dirname, '..');
const KEEP = process.env.PI_KEEP === '1';
const LOGO = process.argv[2] || '';

let pass = 0; let fail = 0;
const check = (label, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${label}`); }
  else { fail += 1; console.log(`FAIL ${label}${detail ? ' :: ' + detail : ''}`); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((resolve, reject) => {
  const s = net.createServer();
  s.on('error', reject);
  s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
});

/* A small valid square PNG (solid color) so the test runs even without a logo arg. */
function solidPng(size, rgb) {
  const zlib = require('node:zlib');
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8-bit truecolor
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y += 1) {
    const off = y * (size * 3 + 1);
    raw[off] = 0;
    for (let x = 0; x < size; x += 1) { raw[off + 1 + x * 3] = rgb[0]; raw[off + 2 + x * 3] = rgb[1]; raw[off + 3 + x * 3] = rgb[2]; }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}
let CRC_TABLE = null;
function crc32(buf) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Int32Array(256);
    for (let n = 0; n < 256; n += 1) { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; CRC_TABLE[n] = c; }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return c ^ 0xffffffff;
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-pwa-icon-'));
const apiPort = await freePort();
const webPort = await freePort();
const API = `http://127.0.0.1:${apiPort}`;
const WEB = `http://127.0.0.1:${webPort}`;

const api = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(apiPort), POS_DATA_DIR: path.join(tmp, 'data'), POS_BACKUP_DIR: path.join(tmp, 'backups') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let apiLog = '';
api.stdout.on('data', (d) => { apiLog += d; });
api.stderr.on('data', (d) => { apiLog += d; });

const vite = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'client', '--host', '127.0.0.1', '--port', String(webPort), '--strictPort'], {
  cwd: root,
  env: { ...process.env, POS_API_TARGET: API },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let viteLog = '';
vite.stdout.on('data', (d) => { viteLog += d; });
vite.stderr.on('data', (d) => { viteLog += d; });

const kill = (p) => { if (p && p.exitCode === null) { p.kill(); } };

try {
  // wait for both servers
  let up = false;
  for (let i = 0; i < 120; i += 1) {
    try { if ((await fetch(`${API}/api/health`)).ok) { up = true; break; } } catch { /* not yet */ }
    await sleep(200);
  }
  check('throwaway API booted', up, up ? '' : apiLog.slice(-400));

  let webUp = false;
  for (let i = 0; i < 120; i += 1) {
    try { const r = await fetch(WEB); if (r.ok || r.status < 500) { webUp = true; break; } } catch { /* not yet */ }
    await sleep(200);
  }
  check('vite dev booted', webUp, webUp ? '' : viteLog.slice(-400));

  const login = await (await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: process.env.PI_PIN || '1234' }),
  })).json();
  const token = login.token;
  check('owner login token obtained', !!token, JSON.stringify(login).slice(0, 120));
  const authHdrs = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  // pick the logo source: the Boss's real webp if given, else a generated square PNG
  let dataUrl; let mime;
  if (LOGO && fs.existsSync(LOGO)) {
    const buf = fs.readFileSync(LOGO);
    const ext = path.extname(LOGO).slice(1).toLowerCase();
    mime = ext === 'webp' ? 'image/webp' : ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    dataUrl = `data:${mime};base64,${buf.toString('base64')}`;
    console.log(`(using real logo: ${LOGO}, ${buf.length} bytes, ${mime})`);
  } else {
    const buf = solidPng(240, [30, 120, 220]);
    mime = 'image/png';
    dataUrl = `data:image/png;base64,${buf.toString('base64')}`;
    console.log('(no logo arg / not found — using generated 240px square PNG)');
  }

  const upRes = await fetch(`${API}/api/upload`, { method: 'POST', headers: authHdrs, body: JSON.stringify({ data: dataUrl }) });
  const upBody = await upRes.json();
  check('logo uploaded via /api/upload', upRes.status === 200 && !!upBody.url, JSON.stringify(upBody));
  const logoUrl = upBody.url;

  // set the logo but DO NOT generate icons — this is the broken pre-feature state
  const patch = await fetch(`${API}/api/settings`, { method: 'PATCH', headers: authHdrs, body: JSON.stringify({ logo_url: logoUrl }) });
  check('PATCH settings logo_url ok', patch.status === 200, String(patch.status));

  const preIcon = await fetch(`${API}/uploads/pwa-icon-192.png`);
  check('pre-state: install icon PNG is missing (404)', preIcon.status === 404, String(preIcon.status));
  const preMan = await (await fetch(`${API}/manifest.webmanifest`)).json();
  check('pre-state: manifest still serves default icon', preMan.icons?.[0]?.src === '/icon-192.png', JSON.stringify(preMan.icons?.[0]));

  // REAL browser: import the shipped makePwaIcons and rasterize the logo the same way the
  // heal does. The logo bytes are passed in as base64 (built into a Blob in-page) so this
  // avoids vite's /uploads proxy and cross-origin canvas tainting entirely — the risk we
  // care about is whether Chrome decodes the real webp and produces valid square PNGs.
  const browser = await chromium.launch();
  const ctx = await browser.newContext();
  await ctx.addInitScript((a) => { localStorage.setItem('pos_auth', JSON.stringify(a)); }, { staff: login.staff, token });
  const page = await ctx.newPage();
  await page.goto(WEB, { waitUntil: 'domcontentloaded' });

  const heal = await page.evaluate(async ({ b64, type }) => {
    const { makePwaIcons } = await import('/src/imageCompress.js');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const blob = new Blob([bytes], { type });
    const icons = await makePwaIcons(blob);
    return { ok: !!(icons.png192 && icons.png512), png192: icons.png192, png512: icons.png512 };
  }, { b64: dataUrl.slice(dataUrl.indexOf(',') + 1), type: mime });

  await browser.close();

  check('makePwaIcons produced png192 data URL', /^data:image\/png;base64,/.test(heal.png192 || ''), (heal.png192 || '').slice(0, 40));
  check('makePwaIcons produced png512 data URL', /^data:image\/png;base64,/.test(heal.png512 || ''), (heal.png512 || '').slice(0, 40));
  check('png512 is larger than png192 (real raster, not a stub)', (heal.png512 || '').length > (heal.png192 || '').length, `${(heal.png192 || '').length}/${(heal.png512 || '').length}`);

  // POST the produced icons exactly as the heal does
  const post = await fetch(`${API}/api/settings/pwa-icons`, {
    method: 'POST', headers: authHdrs, body: JSON.stringify({ png192: heal.png192, png512: heal.png512 }),
  });
  const postBody = await post.json();
  check('POST /api/settings/pwa-icons accepted the generated PNGs', post.status === 200 && !!postBody.version, JSON.stringify(postBody));

  // after heal: files serve and manifest flips to the logo icons
  const iconRes = await fetch(`${API}/uploads/pwa-icon-192.png`);
  check('post-heal: /uploads/pwa-icon-192.png is 200 image/png', iconRes.status === 200 && /^image\/png/.test(iconRes.headers.get('content-type') || ''), `status=${iconRes.status} ct=${iconRes.headers.get('content-type')}`);
  const icon512 = await fetch(`${API}/uploads/pwa-icon-512.png`);
  check('post-heal: /uploads/pwa-icon-512.png is 200 image/png', icon512.status === 200 && /^image\/png/.test(icon512.headers.get('content-type') || ''), `status=${icon512.status}`);
  const man = await (await fetch(`${API}/manifest.webmanifest`)).json();
  check('post-heal: manifest serves cache-busted logo icons', String(man.icons?.[0]?.src || '').startsWith('/uploads/pwa-icon-192.png?v=')
    && String(man.icons?.[1]?.src || '').startsWith('/uploads/pwa-icon-512.png?v='), JSON.stringify(man.icons));

  console.log(`\n=== PWA ICON HEAL: ${fail}/${pass + fail} failing ===`);
} catch (e) {
  console.log(`FAIL uncaught :: ${e?.stack || e}`);
  console.log(`--- api log tail ---\n${apiLog.slice(-600)}`);
  console.log(`--- vite log tail ---\n${viteLog.slice(-600)}`);
  fail += 1;
} finally {
  if (KEEP) console.log(`kept temp dir: ${tmp}`);
  else { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* leave */ } }
  kill(vite); kill(api);
  setTimeout(() => process.exit(fail ? 1 : 0), 300);
}
