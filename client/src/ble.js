import { api } from './api.js';

/* Bluetooth thermal printer via the Web Bluetooth API (BLE only).
   Classic Bluetooth / SPP printers cannot be reached from a browser —
   only BLE printers (most modern 58/80mm ESC/POS units) work. */

const KEY = 'pos_ble_printer';
const SERVICES = [
  '0000ff00-0000-1000-8000-00805f9b34fb', // generic ESC/POS BLE printers (ff00)
  '0000ffe0-0000-1000-8000-00805f9b34fb', // HM-10 style UART bridge (ffe0)
  '49530001-79aa-488f-b682-1d4b1c3c2d0f'  // Epson ESC/POS BLE service
];

let dev = null; // live BluetoothDevice
let ch = null;  // writable GATT characteristic

export const bleSupported = () => typeof navigator !== 'undefined' && 'bluetooth' in navigator;

export function savedBle() {
  try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch { return null; }
}

const saveBle = d => localStorage.setItem(KEY, JSON.stringify(d));

export const bleConnected = () => !!(ch && dev?.gatt?.connected);

async function pickWritable(server) {
  for (const uuid of SERVICES) {
    try {
      const svc = await server.getPrimaryService(uuid);
      const chars = await svc.getCharacteristics();
      const w = chars.find(c => c.properties.writeWithoutResponse && typeof c.writeValueWithoutResponse === 'function')
        || chars.find(c => c.properties.write && typeof c.writeValue === 'function');
      if (w) return w;
    } catch { /* service not offered by this device */ }
  }
  return null;
}

async function attach(device) {
  const server = await device.gatt.connect();
  const writable = await pickWritable(server);
  if (!writable) {
    try { device.gatt.disconnect(); } catch {}
    throw new Error('Bluetooth ပရင့်တာနှင့် ကိုက်ညီသော ESC/POS service မတွေ့ပါ');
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
    if (e?.message?.includes('service')) throw e;
    throw new Error('Bluetooth ပရင့်တာ ချိတ်ဆက်၍ မရပါ — ပရင့်တာကို ဖွင့်ပြီး ပြန်ကြိုးစားပါ');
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
  let size = 512; // shrink automatically when the BLE MTU is small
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
