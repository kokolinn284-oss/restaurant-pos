/* Integration test for dynamic PWA install metadata. Boots a throwaway server on a
   free port with an isolated POS_DATA_DIR (never touches live data), then proves:
     - GET /manifest.webmanifest + /manifest-catalog.webmanifest are served as
       application/manifest+json with Cache-Control no-cache and reflect shop_name.
     - before a logo: default /icon-192.png + /icon-512.png.
     - after saving a custom logo + POSTing generated PNG icons: the manifest points
       at the cache-busted square icons and they serve 200 image/png.
   No Playwright — pure HTTP against the real Express app.

   Usage: node scripts/test-branding.mjs
*/
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';

const root = path.resolve(import.meta.dirname, '..');
// 1x1 valid PNG (signature 89 50 4E 47) — the endpoint only needs a real PNG, not square pixels.
const PNG1 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

let pass = 0;
let fail = 0;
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

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-branding-'));
const port = await freePort();
const server = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(port), POS_DATA_DIR: path.join(tmp, 'data'), POS_BACKUP_DIR: path.join(tmp, 'backups') },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
server.stdout.on('data', (d) => { serverLog += d; });
server.stderr.on('data', (d) => { serverLog += d; });
const API = `http://127.0.0.1:${port}`;

try {
  for (let i = 0; i < 90; i += 1) {
    try { if ((await fetch(`${API}/api/health`)).ok) break; } catch { /* not up yet */ }
    await sleep(200);
  }
  const login = await (await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin: '1234' }),
  })).json();
  const token = login.token;
  check('owner login token obtained', !!token, JSON.stringify(login).slice(0, 120) + (token ? '' : `\n${serverLog.slice(-500)}`));
  const authHdrs = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  /* ---- before any logo ---- */
  const posRes0 = await fetch(`${API}/manifest.webmanifest`);
  const m0 = await posRes0.json();
  check('POS manifest served as application/manifest+json', /application\/manifest\+json/.test(posRes0.headers.get('content-type') || ''), posRes0.headers.get('content-type'));
  check('POS manifest Cache-Control is no-cache, must-revalidate', posRes0.headers.get('cache-control') === 'no-cache, must-revalidate', posRes0.headers.get('cache-control'));
  check('POS manifest uses default square PNG icons (no logo yet)', m0.icons?.[0]?.src === '/icon-192.png' && m0.icons?.[1]?.src === '/icon-512.png', JSON.stringify(m0.icons));
  check('POS manifest is standalone with valid purpose fields', m0.display === 'standalone' && m0.icons.some((i) => i.purpose === 'maskable'), m0.display);

  const catRes0 = await fetch(`${API}/manifest-catalog.webmanifest`);
  const c0 = await catRes0.json();
  check('Catalog manifest has catalog start_url + scope + orientation', c0.start_url === '/#/catalog' && c0.scope === '/' && c0.orientation === 'portrait', JSON.stringify({ s: c0.start_url, sc: c0.scope, o: c0.orientation }));

  /* ---- owner changes shop name + uploads a custom logo + generated icons ---- */
  const newName = 'MY BRANDED SHOP';
  const patch = await fetch(`${API}/api/settings`, {
    method: 'PATCH', headers: authHdrs,
    body: JSON.stringify({ shop_name: newName, logo_url: '/uploads/img_logo_test.png', theme_color: '#123456' }),
  });
  check('PATCH /api/settings ok', patch.status === 200, String(patch.status));
  const icons = await fetch(`${API}/api/settings/pwa-icons`, {
    method: 'POST', headers: authHdrs, body: JSON.stringify({ png192: PNG1, png512: PNG1 }),
  });
  const iconsBody = await icons.json();
  check('POST /api/settings/pwa-icons returns a version', icons.status === 200 && !!iconsBody.version, JSON.stringify(iconsBody));

  /* ---- after: manifests immediately reflect new branding + icons ---- */
  const m1 = await (await fetch(`${API}/manifest.webmanifest`)).json();
  check('POS name now "<shop> · POS"', m1.name === `${newName} · POS`, m1.name);
  check('POS short_name now the shop name', m1.short_name === newName, m1.short_name);
  check('POS theme_color follows settings', m1.theme_color === '#123456', m1.theme_color);
  check('POS icons now cache-busted square PNGs', m1.icons?.[0]?.src === `/uploads/pwa-icon-192.png?v=${iconsBody.version}`
    && m1.icons?.[1]?.src === `/uploads/pwa-icon-512.png?v=${iconsBody.version}` && m1.icons?.[2]?.sizes === '512x512', JSON.stringify(m1.icons));

  const c1 = await (await fetch(`${API}/manifest-catalog.webmanifest`)).json();
  check('Catalog name now "<shop> · မီနူး"', c1.name === `${newName} · မီနူး`, c1.name);
  check('Catalog icons now custom PNGs', String(c1.icons?.[0]?.src || '').startsWith('/uploads/pwa-icon-192.png?v='), JSON.stringify(c1.icons));

  /* ---- generated icon files actually serve as image/png ---- */
  const iconRes = await fetch(`${API}/uploads/pwa-icon-192.png?v=${iconsBody.version}`);
  check('GET /uploads/pwa-icon-192.png?v= is 200 image/png', iconRes.status === 200 && /^image\/png/.test(iconRes.headers.get('content-type') || ''), `status=${iconRes.status} ct=${iconRes.headers.get('content-type')}`);

  /* ---- removing the logo falls back to defaults ---- */
  await fetch(`${API}/api/settings`, { method: 'PATCH', headers: authHdrs, body: JSON.stringify({ logo_url: '' }) });
  const m2 = await (await fetch(`${API}/manifest.webmanifest`)).json();
  check('clearing logo_url falls back to default icons', m2.icons?.[0]?.src === '/icon-192.png', JSON.stringify(m2.icons));

  console.log(`\n=== BRANDING: ${fail}/${pass + fail} failing ===`);
} finally {
  if (server.exitCode === null) { await new Promise((r) => { server.once('exit', r); server.kill(); setTimeout(r, 3000); }); }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* leave temp */ }
}
process.exit(fail ? 1 : 0);
