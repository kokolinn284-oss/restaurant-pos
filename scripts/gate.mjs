/* One-shot release gate: vite build, the self-contained API gates (smoke / offline / timezone /
   demo mode / image upload / paging + totals), then the five Playwright gates (nav / roles /
   toolbar standard / summary density / overflow), then one combined probe step (printer studio +
   bill edit, run back-to-back by scripts/verify-probes.mjs). Every UI gate is driven against
   a throwaway server on a free port with its own POS_DATA_DIR, so the live database
   is never touched and the temp folder is deleted on the way out.

     npm run gate
     GATE_ONLY=nav,toolbars npm run gate      (subset; build always runs)
     GATE_KEEP=1 npm run gate                 (keep the temp dir, print its path)

   The gate env is passed straight through, so TB_SCREENS / TB_VIEWPORTS / TB_THEMES /
   TB_KEEP / NAV_* / SD_SCREENS / OV_WIDTHS still work. Overflow defaults to owner,waiter: the
   cashier rows at 320/390 are 403 permission noise, not layout (HANDOFF §5.6) —
   OV_ROLES=owner,cashier,waiter opts back in.

   Exit code is 0 only when every gate came back clean.
*/
import { spawn } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const VITE = path.join(root, 'node_modules/vite/bin/vite.js');
const KEEP = process.env.GATE_KEEP === '1';
const only = process.env.GATE_ONLY ? process.env.GATE_ONLY.split(',') : null;
const wanted = (key) => !only || only.includes(key);

let tmpDir = null;
let server = null;

const freePort = () => new Promise((resolve, reject) => {
  const probe = net.createServer();
  probe.on('error', reject);
  probe.listen(0, '127.0.0.1', () => {
    const port = probe.address().port;
    probe.close(() => resolve(port));
  });
});

/* Runs one gate: PASS spam is swallowed, everything a script complains about is
   forwarded indented, and the `=== … failing ===` line becomes the summary. */
function step(label, cmd, args, env = {}, timeoutMs = 10 * 60_000) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const child = spawn(cmd, args, {
      cwd: root, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let fails = 0;
    let summary = '';
    let timedOut = false;
    const brief = (s) => s.replace(/\x1b\[[0-9;]*m/g, '').trim().slice(0, 86);
    const report = (line) => {
      if (!line.trim() || line.startsWith('PASS ')) return;
      if (line.startsWith('FAIL ')) fails += 1;
      if (line.startsWith('=== ')) summary = brief(line);
      else if (!summary && /built in |OK —/.test(line)) summary = brief(line);
      console.log(`  | ${line}`);    };
    const feed = (stream) => {
      let buf = '';
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        buf += chunk;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop();
        lines.forEach(report);
      });
      stream.on('end', () => report(buf));
    };
    feed(child.stdout);
    feed(child.stderr);
    const timer = setTimeout(() => {
      timedOut = true;
      console.log(`  | !! ${label} exceeded ${timeoutMs / 1000}s — killing it`);
      child.kill('SIGKILL');
    }, timeoutMs);
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({
        label, timedOut, fails, summary,
        ok: !timedOut && code === 0,
        secs: ((Date.now() - t0) / 1000).toFixed(1),
      });
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ label, timedOut: false, fails: 1, summary: err.message, ok: false, secs: '0' });
    });
  });
}

async function startServer() {
  const port = await freePort();
  tmpDir = await startDir();
  const origin = `http://127.0.0.1:${port}`;
  server = spawn(process.execPath, ['server/index.js'], {
    cwd: root,
    env: {
      ...process.env, PORT: String(port),
      POS_DATA_DIR: path.join(tmpDir, 'data'), POS_BACKUP_DIR: path.join(tmpDir, 'backups'),
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let noise = '';
  server.stderr.setEncoding('utf8');
  server.stderr.on('data', (d) => { noise += d; });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`throwaway server exited (${server.exitCode}):\n${noise.slice(0, 800)}`);
    }
    try {
      const res = await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(1500) });
      if (res.ok) return origin;
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('throwaway server never became healthy within 30s');
}

const startDir = async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'pos-gate-'));
  await fs.mkdir(path.join(dir, 'data'), { recursive: true });
  await fs.mkdir(path.join(dir, 'backups'), { recursive: true });
  return dir;
};

async function stopServer() {
  if (!server) return;
  const child = server;
  server = null;
  if (child.exitCode === null) {
    await new Promise((r) => { child.once('exit', r); child.kill(); setTimeout(r, 5000); });
  }
  if (!tmpDir) return;
  if (KEEP) { console.log(`\ntemp dir kept: ${tmpDir}`); return; }
  // SQLite can hold the file handle for a beat after the process is gone
  for (let i = 0; i < 6; i += 1) {
    try { await fs.rm(tmpDir, { recursive: true, force: true }); return; }
    catch { await new Promise((r) => setTimeout(r, 400)); }
  }
  console.log(`\n!! could not remove ${tmpDir} — delete it manually`);
}

const results = [];
let fatal = null;

try {
  process.on('SIGINT', async () => { await stopServer(); process.exit(130); });
  process.on('SIGTERM', async () => { await stopServer(); process.exit(143); });
  // the gates screenshot failures into data/verify-shots; a fresh clone has no data/
  await fs.mkdir(path.join(root, 'data/verify-shots'), { recursive: true });

  console.log('· build');
  // vite's own bin, not `npm run build`: spawning npm.cmd needs a shell on Windows
  const build = await step('build (vite → dist)', process.execPath, [VITE, 'build'], {}, 5 * 60_000);
  results.push(build);
  if (!build.ok) throw new Error('build failed — the UI gates would test a stale dist/');

  console.log('· throwaway server (isolated POS_DATA_DIR)');
  const origin = await startServer();
  console.log(`  serving dist/ at ${origin}`);

  const plan = [
    ['smoke', 'API + flow smoke', process.execPath, ['scripts/smoke.mjs'], {}, 5 * 60_000],
    ['offline', 'offline draft sync smoke', process.execPath, ['scripts/smoke-offline.mjs'], {}, 5 * 60_000],
    ['tz', 'timezone default + cutoff clock', process.execPath, ['scripts/verify-tz.mjs'], {}, 5 * 60_000],
    ['demo', 'demo mode guard + snapshot reset', process.execPath, ['scripts/verify-demo.mjs'], {}, 8 * 60_000],
    ['nav', 'nav / page-chunk', process.execPath, ['scripts/verify-nav.mjs'],
      { NAV_APP: `${origin}/`, NAV_API: origin }, 10 * 60_000],
    ['roles', 'role permissions + ui-kit', process.execPath, ['scripts/verify-roles.mjs'], {}, 10 * 60_000],
    ['toolbars', 'toolbar standard', process.execPath, ['scripts/verify-toolbars.mjs'],
      { TB_APP: `${origin}/`, TB_API: origin }, 10 * 60_000],
    ['density', 'summary card density', process.execPath, ['scripts/verify-summary-density.mjs'],
      { SD_APP: `${origin}/`, SD_API: origin }, 20 * 60_000],
    ['overflow', 'overflow sweep', process.execPath, ['scripts/verify-overflow.mjs'],
      { OV_APP: `${origin}/`, OV_API: origin, OV_ROLES: process.env.OV_ROLES || 'owner,waiter' }, 10 * 60_000],
    ['imgupload', 'image upload + CSP', process.execPath, ['scripts/verify-image-upload.mjs'], {}, 10 * 60_000],
    ['pagination', 'server paging + totals', process.execPath, ['scripts/verify-pagination.mjs'], {}, 10 * 60_000],
    ['probes', 'printer studio + bill edit probes', process.execPath, ['scripts/verify-probes.mjs'], {}, 25 * 60_000],
  ];
  for (const [key, label, cmd, args, env, ms] of plan) {
    if (!wanted(key)) continue;
    console.log(`\n· ${label}`);
    results.push(await step(label, cmd, args, env, ms));
  }
} catch (err) {
  fatal = err.message;
} finally {
  await stopServer();
}

console.log('\n=== GATE SUMMARY ===');
for (const r of results) {
  console.log(`${r.ok ? '  ok  ' : ' FAIL '} ${r.label.padEnd(30)} ${r.secs.padStart(6)}s  ${r.summary}`);
}
if (fatal) console.log(`  abort: ${fatal}`);
const steps = results.length + (fatal ? 1 : 0);
const bad = results.filter((r) => !r.ok).length + (fatal ? 1 : 0);
console.log(`\n=== GATE: ${bad}/${steps} steps failing ===`);
process.exit(bad ? 1 : 0);
