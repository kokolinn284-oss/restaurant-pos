import { api } from './api.js';

/* Bluetooth thermal printer via the Web Bluetooth API (BLE only).
   Classic Bluetooth / SPP printers cannot be reached from a browser —
   only BLE printers (most modern 58/80mm ESC/POS units) work. */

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

let dev = null; // live BluetoothDevice
let ch = null;  // writable GATT characteristic

export const bleSupported = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

export function savedBle() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}

const saveBle = d => localStorage.setItem(KEY, JSON.stringify(d));

export const bleConnected = () => !!(ch && dev?.gatt?.connected);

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

async function connectWithRetry(device) {
  try {
    return await device.gatt.connect();
  } catch {
    await new Promise(r => setTimeout(r, 350)); // Android / dual-mode printers often drop the very first GATT attempt
    try {
      return await device.gatt.connect();
    } catch (e2) {
      throw new Error(`ချိတ်ဆက်၍ မရပါ — ${e2?.message || e2?.name || e2}`);
    }
  }
}

async function attach(device) {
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
  device.addEventListener('gattserverdisconnected', () => {
    if (dev === device) { dev = null; ch = null; }
  });
  dev = device;
  ch = writable;
  return device;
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
  await attach(device);
  saveBle({ id: device.id, name: device.name || 'Bluetooth printer' });
  return device;
}

/** Forget / unpair: disconnect, drop the browser pairing record, clear storage.
    Lets the user clear a stuck pairing (e.g. a printer still bound to another
    phone) and re-pair cleanly. Works even when the live BLE API is momentarily
    unavailable because the saved record is always removed. */
export async function bleForget() {
  try { if (dev?.gatt?.connected) dev.gatt.disconnect(); } catch { /* already gone */ }
  try {
    const saved = savedBle();
    if (saved && typeof navigator !== 'undefined' && navigator?.bluetooth?.getDevices) {
      const found = (await navigator.bluetooth.getDevices()).find(d => d.id === saved.id);
      if (found?.forget) await found.forget();
    }
  } catch { /* forget() unavailable — removing the saved record is enough */ }
  dev = null;
  ch = null;
  try { localStorage.removeItem(KEY); } catch { /* storage unavailable */ }
}

/** Reconnect to the previously paired device without the chooser. */
async function ensureConnected() {
  if (bleConnected()) return;
  if (!bleSupported()) throw new Error('ဒီဘရောက်ဇာတွင် Bluetooth မရှိပါ — Chrome/Edge ဖြင့်ဖွင့်ပါ');
  const saved = savedBle();
  if (!saved) throw new Error('Bluetooth ပရင့်တာ မချိတ်ရသေးပါ — Settings မှ ချိတ်ဆက်ပါ');
  let device = null;
  try {
    const devices = await navigator.bluetooth.getDevices();
    device = devices.find(d => d.id === saved.id) || null;
  } catch { /* getDevices unavailable */ }
  if (!device) throw new Error('Bluetooth ပရင့်တာ ပြန်တွေ့မရပါ — Settings မှ ပြန်ချိတ်ပါ');
  try {
    await attach(device);
  } catch (e) {
    if (e?.message?.includes('service')) throw e; // already carries the discovered-services diagnostic
    // Surface the exact connect failure (busy / already paired to another phone /
    // Classic-BT-only unit) rather than hiding it behind a generic hint.
    throw new Error(`Bluetooth ပရင့်တာ ချိတ်ဆက်၍ မရပါ — ${e?.message || e?.name || 'unknown error'}`);
  }
}

function escposBytes(text) {
  /* the server text already carries its own trailing feed lines */
  const body = new TextEncoder().encode(String(text ?? ''));
  const out = new Uint8Array(2 + body.length + 3);
  out.set([0x1b, 0x40], 0);                    // ESC @ — initialize
  out.set(body, 2);
  out.set([0x1d, 0x56, 0x00], 2 + body.length); // GS V 0 — full cut
  return out;
}

async function writeAll(bytes) {
  const noResp = !!ch.properties.writeWithoutResponse && typeof ch.writeValueWithoutResponse === 'function';
  const withResp = !!ch.properties.write && typeof ch.writeValue === 'function';
  if (!noResp && !withResp) throw new Error('ပရင့်တာက စာသား လက်ခံနိုင်ခြင်း မရှိပါ');
  let size = 160; // safe band for YCP-801/OEM BLE that stall on 512-byte writes; halves to 20 on MTU errors
  let off = 0;
  while (off < bytes.length) {
    const chunk = bytes.subarray(off, Math.min(off + size, bytes.length));
    try {
      if (noResp) await ch.writeValueWithoutResponse(chunk);
      else await ch.writeValue(chunk);
      off += chunk.length;
    } catch (e) {
      const lenErr = e?.name === 'InvalidAttributeLengthError' || /length|mtu/i.test(String(e?.message || ''));
      if (lenErr && size > 20) { size = Math.max(20, Math.floor(size / 2)); continue; }
      throw new Error(`Bluetoothဖြင့် ပရင့်၍ မရပါ — ${e?.message || e?.name || ''}`.trim());
    }
    if (noResp) await new Promise(r => setTimeout(r, 10)); // let the printer UART buffer drain between writeWithoutResponse chunks
  }
}

/** Send receipt/kitchen text to the paired BLE printer. */
export async function blePrint(text) {
  await ensureConnected();
  await writeAll(escposBytes(String(text ?? '')));
}

/** Fetch print text from the server, then send it over Bluetooth.
    The click that calls this counts as the user gesture for the first-time chooser. */
export async function printViaBluetooth(path) {
  const { text } = await api(path);
  if (!savedBle()) await blePair();
  await blePrint(text);
}
