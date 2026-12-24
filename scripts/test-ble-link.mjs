/* Node unit/mock test for the Bluetooth link hardening in client/src/ble.js:
   paced writes with buffer-full back-off, connect retries that reset the Android
   GATT client, and the print queue that keeps two receipts from interleaving.
   Complements scripts/test-ble-pickwritable.mjs (service discovery). No browser.

   Usage:
     node scripts/test-ble-link.mjs
*/
import { writeAll, connectWithRetry, bleTask } from '../client/src/ble.js';

let pass = 0;
let fail = 0;
const check = (label, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${label}`); }
  else { fail += 1; console.log(`FAIL ${label}${detail ? ' :: ' + detail : ''}`); }
};

const ATT = 20;
const bytes = (n) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + 3) & 0xff);
const concat = (list) => {
  const out = new Uint8Array(list.reduce((s, c) => s + c.length, 0));
  let o = 0;
  for (const c of list) { out.set(c, o); o += c.length; }
  return out;
};
const eq = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

function makeChar({ rejectOn = new Set() } = {}) {
  const sent = [];
  let calls = 0;
  return {
    sent,
    calls: () => calls,
    properties: { writeWithoutResponse: true, write: false, read: false },
    writeValueWithoutResponse: async (v) => {
      calls += 1;
      if (rejectOn.has(calls)) {
        const err = new Error('GATT queue full');
        err.name = 'NetworkError';
        throw err;
      }
      sent.push(v.slice());
    },
  };
}

/* 1) every byte lands exactly once, in order, and no packet exceeds the 23-byte MTU payload */
{
  const payload = bytes(437); // deliberately not a multiple of ATT_PAYLOAD
  const char = makeChar();
  await writeAll(char, payload);
  const sizes = char.sent.map((c) => c.length);
  check('437-byte payload reassembled byte-for-byte', eq(concat(char.sent), payload), `${char.sent.length} writes`);
  check('no write exceeds the 20-byte ATT payload', sizes.every((s) => s > 0 && s <= ATT), String(Math.max(...sizes)));
  check('tail packet carries the remainder only', sizes[sizes.length - 1] === 437 % ATT, String(sizes[sizes.length - 1]));
}

/* 2) a full printer buffer slows the pace down and resends the SAME packet — no bytes lost
      (this is the Honor/Android disconnect cause: 160-byte bursts with no back-pressure) */
{
  const payload = bytes(300);
  const char = makeChar({ rejectOn: new Set([3, 4, 9]) });
  await writeAll(char, payload);
  check('buffer-full rejections recover and send everything', eq(concat(char.sent), payload), `${char.calls()} calls`);
  check('rejected packets are retried, not skipped', char.calls() === 15 + 3, `calls=${char.calls()} for 15 packets`);
  check('no empty packet written while backing off', char.sent.every((s) => s.length > 0 && s.length <= ATT));
}

/* 3) negative control: a printer that keeps rejecting one packet must abort, not spin forever */
{
  const always = {
    properties: { writeWithoutResponse: true, write: false },
    writeValueWithoutResponse: async () => { const e = new Error('busy'); e.name = 'NetworkError'; throw e; },
  };
  let msg = 'did not throw';
  try { await writeAll(always, bytes(60)); } catch (e) { msg = e.message; }
  check('aborts after 8 consecutive failures on one packet', /လက်ခံရပ်နား/.test(msg), msg);
}

/* 4) a characteristic with neither write mode is reported instead of silently printing nothing */
{
  const ro = { properties: { writeWithoutResponse: false, write: false } };
  let msg = 'did not throw';
  try { await writeAll(ro, bytes(20)); } catch (e) { msg = e.message; }
  check('rejects a read-only characteristic', /လက်ခံနိုင်ခြင်း မရှိ/.test(msg), msg);
  let noChar = 'did not throw';
  try { await writeAll(null, bytes(20)); } catch (e) { noChar = e.message; }
  check('rejects a dropped characteristic handle', /ပြန်ချိတ်/.test(noChar), noChar);
}

/* 5) connect retries the Android handshake and resets the GATT client between attempts */
{
  let attempts = 0;
  let resets = 0;
  const device = {
    gatt: {
      get connected() { return false; },
      connect: async () => {
        attempts += 1;
        if (attempts < 3) { const e = new Error('GATT internal error on connection attempt (133)'); e.name = 'NetworkError'; throw e; }
        return { ok: true };
      },
      disconnect: () => { resets += 1; },
    },
  };
  const server = await connectWithRetry(device);
  check('recovers on the 3rd connect attempt', server?.ok === true, `attempts=${attempts}`);
  check('disconnects between failed attempts to clear status 133', resets === 2, `resets=${resets}`);
}

/* 6) exhausted connect attempts surface the device error rather than a generic hint */
{
  const device = {
    gatt: {
      connected: false,
      connect: async () => { throw new Error('device already paired to another phone'); },
      disconnect: () => {},
    },
  };
  let msg = 'did not throw';
  try { await connectWithRetry(device); } catch (e) { msg = e.message; }
  check('reports the last connect failure verbatim', /another phone/.test(msg), msg);
}

/* 7) two prints cannot interleave their raster bytes, and one rejection cannot wedge the queue */
{
  const log = [];
  const task = (name, ms, boom = false) => bleTask(async () => {
    log.push(`${name}:start`);
    await new Promise((r) => setTimeout(r, ms));
    log.push(`${name}:end`);
    if (boom) throw new Error('printer offline');
  });
  const a = task('a', 30);
  const b = task('b', 5, true);
  const [ra, rb] = await Promise.allSettled([a, b]);
  check('queued prints run strictly one at a time', log.join(',') === 'a:start,a:end,b:start,b:end', log.join(','));
  check('a queued rejection reaches its own caller only', ra.status === 'fulfilled' && rb.status === 'rejected', `${ra.status}/${rb.status}`);

  log.length = 0;
  await Promise.allSettled([task('c', 5, true), task('d', 5)]);
  const c = log.indexOf('d:start');
  check('a rejected task does not wedge the queue', c > -1 && log[log.length - 1] === 'd:end', log.join(','));
}

/* 8) re-seeded case against the shipped-before policy. A 200-byte UART buffer draining at
      3 bytes/ms is in range for a YCP-801-class BLE link. Because setTimeout can only run
      *late*, the 160-byte burst is guaranteed to overrun it on the second write, while a
      paced 20-byte packet always drains clear before the next one — so this compares the
      two policies without depending on timer precision. */
{
  const payload = bytes(900);
  const MODEL = { capacity: 200, rate: 3 }; // bytes per ms

  const makeModel = () => {
    let used = 0;
    let last = Date.now();
    const m = {
      delivered: 0,
      accept(len, isLenError) {
        const now = Date.now();
        used = Math.max(0, used - (now - last) * MODEL.rate);
        last = now;
        if (used + len > MODEL.capacity) {
          const e = new Error('buffer full');
          e.name = isLenError ? 'InvalidAttributeLengthError' : 'NetworkError';
          throw e;
        }
        used += len;
        m.delivered += len;
      },
    };
    return m;
  };

  // the previous implementation, reproduced verbatim in behaviour
  const legacyWriteAll = async (model, buf) => {
    let size = 160;
    let off = 0;
    while (off < buf.length) {
      const chunk = buf.subarray(off, Math.min(off + size, buf.length));
      try {
        model.accept(chunk.length, false);
        off += chunk.length;
      } catch (e) {
        const lenErr = e?.name === 'InvalidAttributeLengthError' || /length|mtu/i.test(String(e?.message || ''));
        if (lenErr && size > 20) { size = Math.max(20, Math.floor(size / 2)); continue; }
        throw new Error(`Bluetoothဖြင့် ပရင့်၍ မရပါ — ${e?.message || e?.name || ''}`.trim());
      }
      await new Promise((r) => setTimeout(r, 10));
    }
  };

  const legacyModel = makeModel();
  let legacy = 'completed';
  try { await legacyWriteAll(legacyModel, payload); } catch (e) { legacy = e.message; }
  check('re-seeded: the old 160-byte/10 ms burst overruns the printer', /ပရင့်၍ မရ/.test(legacy), legacy);
  check('re-seeded: the old burst left the receipt half-written', legacyModel.delivered < payload.length, `${legacyModel.delivered}/${payload.length}`);

  const model = makeModel();
  const char = {
    properties: { writeWithoutResponse: true, write: false },
    writeValueWithoutResponse: async (v) => model.accept(v.length, false),
  };
  let paced = 'completed';
  try { await writeAll(char, payload); } catch (e) { paced = e.message; }
  check('re-seeded: the paced writer delivers the whole payload', paced === 'completed' && model.delivered === payload.length, `${model.delivered}/${payload.length} — ${paced}`);
}

/* 9) adaptive chunking: uses larger packets on modern BLE printers, shrinks cleanly to 20 bytes on MTU error */
{
  const payload = bytes(600);
  const fastChar = makeChar();
  await writeAll(fastChar, payload, { adaptiveChunk: true });
  check('adaptive mode sends 600 bytes in 5 writes (120B each)', fastChar.sent.length === 5 && eq(concat(fastChar.sent), payload), `writes=${fastChar.sent.length}`);

  const sent = [];
  const mtu23Char = {
    properties: { writeWithoutResponse: true, write: false },
    writeValueWithoutResponse: async (v) => {
      if (v.length > 20) {
        const e = new Error('GATT attribute length exceeds MTU');
        e.name = 'InvalidAttributeLengthError';
        throw e;
      }
      sent.push(v.slice());
    },
  };
  await writeAll(mtu23Char, payload, { adaptiveChunk: true });
  check('adaptive mode shrinks cleanly to <=20B on MTU error without losing bytes', eq(concat(sent), payload) && sent.every((c) => c.length <= 20), `writes=${sent.length}`);
}

console.log(`\n=== BLE link: ${fail}/${pass + fail} failing ===`);
process.exit(fail ? 1 : 0);
