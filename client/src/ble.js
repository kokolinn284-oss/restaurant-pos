import { renderReceiptRaster } from './receiptImage.js';

/* Bluetooth thermal printer via the Web Bluetooth API (BLE only).
   Classic Bluetooth / SPP printers cannot be reached from a browser —
   only BLE printers (most modern 58/80mm ESC/POS units) work.
   Burmese text cannot be sent as ESC/POS bytes (the printer has no Myanmar
   font / shaping), so receipts render to a canvas raster image instead. */

const KEY = 'pos_ble_printer';
const SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // standard thermal printer BLE service (18f0)
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // common 58/80mm mobile ESC/POS
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC / Microchip transparent UART (dual-mode)
  '0000ff00-0000-1000-8000-00805f9b34fb', // generic ESC/POS BLE printers (ff00)
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 style UART bridge (ffe0)
  '49530001-79aa-488f-b682-1d4b1c3c2d0f', // Epson ESC/POS BLE service
  '0000fff0-0000-1000-8000-00805f9b34fb', // OEM BLE UART
  '0000fee7-0000-1000-8000-00805f9b34fb', // OEM / WeChat BLE bridge
  '0000ae00-0000-1000-8000-00805f9b34fb', // JieLi / OEM BLE printer
  '0000ae30-0000-1000-8000-00805f9b34fb', // JieLi / OEM BLE printer variant
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f', // POS BLE printer UART
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e', // Nordic UART Service
  '0000af30-0000-1000-8000-00805f9b34fb'  // alternative OEM printer service
];

/* GAP / GATT / Device-Info services never carry a writable print channel —
   skip them in the fallback scan so we do not mistake them for the printer. */
const SKIP_SERVICES = new Set([
  '00001800-0000-1000-8000-00805f9b34fb',
  '00001801-0000-1000-8000-00805f9b34fb',
  '0000180a-0000-1000-8000-00805f9b34fb'
]);

/* Android freezes the PWA renderer as soon as the screen goes off or the app is
   swapped out (worst on Honor MagicOS), which severs GATT. The link therefore has
   to be treated as always-droppable: reconnect on a backoff, and come straight
   back when the app returns to the foreground. */
const WD_BACKOFF = [900, 2000, 4000, 8000, 15000];
const CONNECT_DELAYS = [0, 500, 1500, 3000];

/* One ATT packet must fit the mandatory 23-byte MTU, so 20 bytes is the largest
   value any printer is guaranteed to accept as a single packet. Writing 160 bytes
   makes Chrome fragment and burst them into one un-paced HCI batch, which overruns
   a small printer UART buffer and drops the link mid-receipt. */
const ATT_PAYLOAD = 20;
const ADAPTIVE_MAX_CHUNK = 120; // ~6x fewer GATT writes on modern BLE printers (MTU >= 123); shrinks back to 20 on error
const PACE_MIN_MS = 0;
const PACE_INITIAL_BACKOFF_MS = 4;
const PACE_MAX_MS = 60;
const PACE_STEP_MS = 4;
const FAST_STREAK = 24;   // writes landing this cleanly in a row → try speeding up again
const MAX_CHUNK_FAILS = 8;

const isLengthError = (e) =>
  e?.name === 'InvalidAttributeLengthError' || /length|mtu|too long|exceed/i.test(String(e?.message || ''));

const sleep = ms => new Promise(r => setTimeout(r, ms));

let dev = null;     // live connected BluetoothDevice
let lastDev = null; // last paired/seen BluetoothDevice (kept across drops so Android reconnect works even when getDevices() returns [])
let ch = null;      // writable GATT characteristic
let attachInFlight = null; // shared so two prints cannot call gatt.connect() at once
let attachTarget = null;   // ... but only for the same device, never across a re-pair
let queueTail = Promise.resolve(); // prints run one at a time; interleaved rasters garble
const bound = new WeakSet(); // devices with a disconnect listener already installed
let wdTimer = null;
let wdAttempt = 0;
let wdActive = false;
const listeners = new Set();

export const bleSupported = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

export function savedBle() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}

const saveBle = d => localStorage.setItem(KEY, JSON.stringify(d));

export const bleConnected = () => !!(ch && dev?.gatt?.connected);

/** 'connected' | 'retrying' | 'idle' — the badge state, including the watchdog. */
export function bleStatus() {
  if (bleConnected()) return 'connected';
  return wdActive ? 'retrying' : 'idle';
}

function emit() {
  for (const fn of listeners) {
    try { fn(bleStatus()); } catch { /* a broken listener must not take the link down */ }
  }
}

/** Subscribe to connect/disconnect/retry transitions. Returns an unsubscribe. */
export function onBleChange(fn) {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/* A task runs strictly after every previously queued task, even if one rejected,
   so a failed print can never wedge the printer or interleave with the next. */
export function bleTask(fn) {
  const run = queueTail.then(fn, fn);
  queueTail = run.then(() => {}, () => {});
  return run;
}

function firstWritable(svc) {
  return svc.getCharacteristics().then(chars =>
    chars.find(c => c.properties.writeWithoutResponse && typeof c.writeValueWithoutResponse === 'function')
    || chars.find(c => c.properties.write && typeof c.writeValue === 'function')
    || null);
}

/* Known thermal/OEM services first (in order); when none match, scan every
   permitted service for any writable characteristic — catches unusual vendor
   UUIDs such as the YCP-801's print channel. */
export async function pickWritable(server) {
  for (const uuid of SERVICES) {
    try {
      const svc = await server.getPrimaryService(uuid);
      const w = await firstWritable(svc);
      if (w) return w;
    } catch { /* service not offered by this device */ }
  }
  try {
    const services = await server.getPrimaryServices();
    for (const svc of services) {
      if (SKIP_SERVICES.has(svc.uuid)) continue;
      const w = await firstWritable(svc);
      if (w) return w;
    }
  } catch { /* getPrimaryServices unavailable or none permitted */ }
  return null;
}

export async function connectWithRetry(device) {
  let last;
  for (const delay of CONNECT_DELAYS) {
    if (delay) await sleep(delay);
    try {
      return await device.gatt.connect();
    } catch (e) {
      last = e;
      // Android keeps the GATT client mid-handshake after a failure; without this
      // reset every following attempt fails with the same status 133.
      try { device.gatt.disconnect(); } catch { /* nothing to reset */ }
    }
  }
  throw new Error(`ချိတ်ဆက်၍ မရပါ — ${last?.message || last?.name || last}`);
}

function stopWatchdog() {
  if (wdTimer) clearTimeout(wdTimer);
  wdTimer = null;
  wdAttempt = 0;
  wdActive = false;
}

function armWatchdog() {
  if (wdTimer || !savedBle() || bleConnected()) return;
  if (wdAttempt >= WD_BACKOFF.length) { wdActive = false; emit(); return; } // exhausted — next print or foreground
  wdActive = true;
  wdTimer = setTimeout(reconnectAttempt, WD_BACKOFF[wdAttempt]);
  emit();
}

async function findSavedDevice(saved) {
  if (!saved) return null;
  if (lastDev && lastDev.id === saved.id) return lastDev;
  try {
    const devices = navigator?.bluetooth?.getDevices ? await navigator.bluetooth.getDevices() : [];
    const found = devices.find(d => d.id === saved.id) || null;
    if (found) lastDev = found;
    return found;
  } catch {
    return null;
  }
}

async function reconnectAttempt() {
  wdTimer = null;
  wdAttempt += 1;
  emit();
  try {
    const device = await findSavedDevice(savedBle());
    if (device) await connectLocked(device);
  } catch { /* printer still unreachable — back off and try again */ }
  if (bleConnected()) stopWatchdog();
  else armWatchdog();
  emit();
}

/* One disconnect listener per device for the whole session — attach() runs on
   every reconnect, so a fresh addEventListener there would stack a handler each time. */
function bindDisconnect(device) {
  if (bound.has(device)) return;
  bound.add(device);
  device.addEventListener('gattserverdisconnected', () => {
    if (dev !== device) return;
    dev = null;
    ch = null;
    emit();
    armWatchdog();
  });
}

async function attach(device) {
  bindDisconnect(device);
  const server = await connectWithRetry(device);
  const writable = await pickWritable(server);
  if (!writable) {
    let diag = '';
    try {
      const uuids = (await server.getPrimaryServices()).map(s => s.uuid);
      diag = ` [services: ${uuids.length ? uuids.join(', ') : 'none'}]`;
    } catch { /* cannot enumerate — fall back to the plain message */ }
    try { device.gatt.disconnect(); } catch {}
    throw new Error(`Bluetooth ပရင့်တာနှင့် ကိုက်ညီသော ESC/POS service မတွေ့ပါ${diag}`);
  }
  dev = device;
  lastDev = device;
  ch = writable;
  stopWatchdog();
  emit();
  return device;
}

function connectLocked(device) {
  if (attachInFlight && attachTarget === device) return attachInFlight;
  attachTarget = device;
  attachInFlight = attach(device).finally(() => {
    if (attachTarget === device) { attachInFlight = null; attachTarget = null; }
  });
  return attachInFlight;
}

/** Pair: opens the browser's device chooser (needs a user gesture). */
export async function blePair() {
  if (!bleSupported()) throw new Error('ဒီဘရောက်ဇာတွင် Bluetooth မရှိပါ — Chrome/Edge ဖြင့်ဖွင့်ပါ');
  let device;
  try {
    device = await navigator.bluetooth.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES });
  } catch (e) {
    if (e?.name === 'NotFoundError') throw new Error('ပရင့်တာ ရွေးချယ်မှု ပယ်ဖျက်ခဲ့သည်');
    throw new Error(e?.message || 'Bluetooth ချိတ်ဆက်၍ မရပါ');
  }
  await connectLocked(device);
  saveBle({ id: device.id, name: device.name || 'Bluetooth printer' });
  return device;
}

/** Forget / unpair: stop the watchdog, disconnect, drop the browser pairing record,
    clear storage. Lets the user clear a stuck pairing (e.g. a printer still bound to
    another phone) and re-pair cleanly. Works even when the live BLE API is momentarily
    unavailable because the saved record is always removed. */
export async function bleForget() {
  stopWatchdog();
  try { if (dev?.gatt?.connected) dev.gatt.disconnect(); } catch { /* already gone */ }
  try {
    const saved = savedBle();
    if (saved && typeof navigator !== 'undefined' && navigator?.bluetooth?.getDevices) {
      const found = (await navigator.bluetooth.getDevices()).find(d => d.id === saved.id);
      if (found?.forget) await found.forget();
    } else if (lastDev?.forget) {
      await lastDev.forget();
    }
  } catch { /* forget() unavailable — removing the saved record is enough */ }
  dev = null;
  lastDev = null;
  ch = null;
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
  emit();
}

/** Reconnect to the previously paired device without the chooser. */
async function ensureConnected() {
  if (bleConnected()) return;
  if (!bleSupported()) throw new Error('ဒီဘရောက်ဇာတွင် Bluetooth မရှိပါ — Chrome/Edge ဖြင့်ဖွင့်ပါ');
  const saved = savedBle();
  if (!saved) throw new Error('Bluetooth ပရင့်တာ မချိတ်ရသေးပါ — Settings မှ ချိတ်ဆက်ပါ');
  const device = await findSavedDevice(saved);
  if (!device) throw new Error('Bluetooth ပရင့်တာ ပြန်တွေ့မရပါ — Settings မှ ပြန်ချိတ်ပါ');
  try {
    await connectLocked(device);
  } catch (e) {
    if (e?.message?.includes('service')) throw e; // already carries the discovered-services diagnostic
    // Surface the exact connect failure (busy / already paired to another phone /
    // Classic-BT-only unit) rather than hiding it behind a generic hint.
    throw new Error(`Bluetooth ပရင့်တာ ချိတ်ဆက်၍ မရပါ — ${e?.message || e?.name || 'unknown error'}`);
  }
}

/** Manual one-tap reconnect using the saved device (no chooser if still known). */
export async function bleReconnect() {
  if (bleConnected()) return dev;
  return ensureConnected();
}

/* writeWithoutResponse gets no ATT reply, so nothing reports a full printer buffer —
   Chrome rejects the pending write instead. Treat that as "too fast": slow the pace
   down, resend the same packet, then creep back up while writes keep landing. */
export async function writeAll(char, bytes, opt = {}) {
  if (!char) throw new Error('Bluetooth ပရင့်တာ မချိတ်ရသေးပါ — Settings မှ ပြန်ချိတ်ပါ');
  const noResp = !!char.properties.writeWithoutResponse && typeof char.writeValueWithoutResponse === 'function';
  const withResp = !!char.properties.write && typeof char.writeValue === 'function';
  if (!noResp && !withResp) throw new Error('ပရင့်တာက စာသား လက်ခံနိုင်ခြင်း မရှိပါ');

  const adaptive = !!opt.adaptiveChunk;
  let chunkSize = adaptive ? Math.max(ATT_PAYLOAD, Math.min(ADAPTIVE_MAX_CHUNK, opt.maxChunk || ADAPTIVE_MAX_CHUNK)) : ATT_PAYLOAD;
  let pace = PACE_MIN_MS;
  let landed = 0;
  let fails = 0;
  let off = 0;

  while (off < bytes.length) {
    const chunk = bytes.subarray(off, Math.min(off + chunkSize, bytes.length));
    try {
      if (noResp) await char.writeValueWithoutResponse(chunk);
      else await char.writeValue(chunk);
      off += chunk.length;
      fails = 0;
      if (pace > PACE_MIN_MS && ++landed >= FAST_STREAK) {
        pace = Math.max(PACE_MIN_MS, pace - PACE_STEP_MS);
        landed = 0;
      }
    } catch (e) {
      // If the printer/MTU rejects a larger packet, step the chunk size down cleanly without losing bytes.
      if (chunkSize > ATT_PAYLOAD && isLengthError(e)) {
        chunkSize = Math.max(ATT_PAYLOAD, Math.floor(chunkSize / 2));
        landed = 0;
        continue;
      }
      if (++fails > MAX_CHUNK_FAILS) {
        throw new Error(`ပရင့်တာက ဒေတာ လက်ခံရပ်နားသွားပါသည် — ${e?.message || e?.name || ''}`.trim());
      }
      if (chunkSize > ATT_PAYLOAD) {
        chunkSize = Math.max(ATT_PAYLOAD, Math.floor(chunkSize / 2));
      }
      pace = Math.min(PACE_MAX_MS, pace === 0 ? PACE_INITIAL_BACKOFF_MS : pace * 2 + PACE_STEP_MS);
      landed = 0;
      await sleep(pace);
      continue;
    }
    // with-response writes are already flow-controlled by the ATT reply; only sleep
    // on writeWithoutResponse when back-pressure has actually raised the pace above 0.
    if (noResp && pace > 0) await sleep(pace);
  }
}

/** Print a receipt/kitchen ticket as a raster image over Bluetooth, so Burmese and
    column alignment come out exactly as on screen. `order` is the client order object
    (or pass `ticket` with kind='kitchen'). Pairing happens synchronously before entering
    the async queue so Chrome preserves the user gesture for requestDevice(). */
export async function printReceiptViaBluetooth(order, settings, t, kind = 'receipt', ticket) {
  let pairPromise = null;
  if (!savedBle()) {
    // Must start requestDevice() immediately inside the click handler's user gesture.
    pairPromise = blePair();
  }
  return bleTask(async () => {
    if (pairPromise) await pairPromise;
    else await ensureConnected();
    const bytes = await renderReceiptRaster({ order, settings, t, kind, ticket, skipBlankRows: true });
    await writeAll(ch, bytes, { adaptiveChunk: true });
  });
}

/** Re-kick the reconnect watchdog. Android/Honor freeze the renderer on screen-off and
    the GATT link never survives it, so coming back to the foreground has to re-establish
    it instead of leaving the badge red until the cashier presses print. App wires this to
    `visibilitychange` while signed in; keeping it out of module scope also leaves ble.js
    free of DOM side effects for scripts/test-ble-*.mjs. */
export function bleResume() {
  if (bleConnected() || !savedBle()) return;
  wdAttempt = 0;
  armWatchdog();
}
