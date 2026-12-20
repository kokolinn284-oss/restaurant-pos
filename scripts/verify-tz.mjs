/*
 * Timezone gate.
 *
 * Two separate clocks matter and they are not the same one: Node answers from its bundled ICU,
 * while `datetime('now','localtime')` — the expression that stamps every row and every daily
 * cutoff — is answered by the C library, which needs the host's zone files. A container can pass
 * the first and fail the second, so each case below asserts both readings and that they agree.
 *
 *   default   TZ absent, the way a host that runs `node server/index.js` straight arrives
 *   operator  TZ=UTC on purpose: the code must honour it and warn, not silently override it
 *
 * Both boots use a throwaway POS_DATA_DIR and a random port.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const root = path.resolve(import.meta.dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pos-tz-'));
/* helpers.js opens the database on import, so the probe process must not point at a real data dir. */
process.env.POS_DATA_DIR = path.join(tmp, 'probe');

let failed = 0;
let passed = 0;
const check = (cond, message) => {
  if (cond) { passed += 1; return true; }
  failed += 1;
  console.error(`  FAIL ${message}`);
  return false;
};
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function boot({ tz, port, dataDir }) {
  const env = { ...process.env, PORT: String(port), POS_DATA_DIR: dataDir, POS_BACKUP_DIR: path.join(dataDir, 'bak') };
  if (tz === null) delete env.TZ; else env.TZ = tz;
  const server = spawn(process.execPath, ['server/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  server.stdout.on('data', d => { log += d; });
  server.stderr.on('data', d => { log += d; });
  const base = `http://127.0.0.1:${port}`;
  const req = async (p, { method = 'GET', body, token } = {}) => {
    const res = await fetch(base + p, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {})
    });
    const text = await res.text();
    let data = null;
    try { data = JSON.parse(text); } catch {}
    return { status: res.status, data };
  };
  for (let i = 0; i < 80; i++) {
    try {
      const res = await req('/api/health');
      if (res.status === 200) return { server, log: () => log, req, base };
    } catch {}
    await sleep(200);
  }
  return { server, log: () => log, req, failedToBoot: true };
}

async function stop(handle) {
  handle.server.kill();
  await new Promise(r => {
    if (handle.server.exitCode !== null) return r();
    handle.server.once('exit', () => r());
    setTimeout(r, 2000);
  });
}

const ZONE_NAMES = ['Asia/Yangon', 'Asia/Rangoon'];

try {
  /* ---- case 1: no TZ in the environment (a fresh instance, e.g. a second branch) ---- */
  const a = await boot({ tz: null, port: 4760 + Math.floor(Math.random() * 30), dataDir: path.join(tmp, 'default') });
  check(!a.failedToBoot, 'server with TZ unset did not start');
  if (!a.failedToBoot) {
    const health = (await a.req('/api/health')).data;
    check(health.tzOffsetMinutes === 390,
      `TZ unset must fall back to Asia/Yangon (390), got ${health.tzOffsetMinutes}`);
    check(health.sqliteTzOffsetMinutes === 390,
      `SQLite must report 390, got ${health.sqliteTzOffsetMinutes} — host is missing zone files`);
    check(health.tzConsistent === true,
      `Node and SQLite disagree (${health.tzOffsetMinutes} vs ${health.sqliteTzOffsetMinutes}) — rows are written by SQLite`);
    check(ZONE_NAMES.includes(health.timezone), `health.timezone must name the Yangon zone, got ${health.timezone}`);
    check(!/\[tz\]/.test(a.log()), `a correctly configured host must not warn, log was:\n${a.log()}`);

    const login = await a.req('/api/auth/login', { method: 'POST', body: { pin: '1234' } });
    const token = login.data?.token;
    check(!!token, 'owner login failed on the default-timezone boot');
    const bootData = (await a.req('/api/bootstrap', { token })).data;
    check(bootData.server_tz_offset_minutes === 390,
      `bootstrap server_tz_offset_minutes must be 390, got ${bootData.server_tz_offset_minutes}`);
  }
  await stop(a);

  /* ---- case 2: the operator set TZ, the code must not overwrite it ---- */
  const b = await boot({ tz: 'UTC', port: 4791 + Math.floor(Math.random() * 20), dataDir: path.join(tmp, 'operator') });
  check(!b.failedToBoot, 'server with TZ=UTC did not start');
  if (!b.failedToBoot) {
    const health = (await b.req('/api/health')).data;
    check(health.tzOffsetMinutes === 0, `an explicit TZ=UTC must win, got offset ${health.tzOffsetMinutes}`);
    check(health.sqliteTzOffsetMinutes === 0, `SQLite must follow the explicit TZ=UTC, got ${health.sqliteTzOffsetMinutes}`);
    check(/\[tz\].*Start with TZ=Asia\/Yangon/.test(b.log()),
      `a UTC host must print the [tz] warning, log was:\n${b.log()}`);
  }
  await stop(b);

  /* ---- the instant→shop-wall-clock renderer used for offline drafts ---- */
  const { naiveShopTs } = await import(pathToFileURL(path.join(root, 'server/utils/helpers.js')).href);
  check(naiveShopTs(Date.UTC(2026, 11, 20, 4, 0, 0)) === '2026-12-20 10:30:00',
    `04:00Z must render 10:30 shop time, got ${naiveShopTs(Date.UTC(2026, 11, 20, 4, 0, 0))}`);
  check(naiveShopTs(Date.UTC(2026, 11, 20, 17, 45, 0)) === '2026-12-21 00:15:00',
    `a 17:45Z bill belongs to the next shop day, got ${naiveShopTs(Date.UTC(2026, 11, 20, 17, 45, 0))}`);
  check(naiveShopTs(Date.UTC(2026, 0, 1, 0, 0, 0)) === '2026-01-01 06:30:00',
    `new-year midnight must render 06:30 shop time, got ${naiveShopTs(Date.UTC(2026, 0, 1, 0, 0, 0))}`);
  for (const junk of [null, undefined, 0, -1, 'x', NaN, 8.64e15 + 1]) {
    check(naiveShopTs(junk) === null, `naiveShopTs(${String(junk)}) must be null, got ${naiveShopTs(junk)}`);
  }
} catch (e) {
  failed += 1;
  console.error(`  FAIL fatal: ${e?.stack || e}`);
} finally {
  /* Windows keeps the WAL handle alive for a moment after the child exits. */
  for (let i = 0; i < 20; i++) {
    try { fs.rmSync(tmp, { recursive: true, force: true }); break; } catch { await sleep(250); }
  }
}

console.log(`\n=== TZ VERIFY: ${failed}/${passed + failed} failing ===`);
process.exit(failed ? 1 : 0);
