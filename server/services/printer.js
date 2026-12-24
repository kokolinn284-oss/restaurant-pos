import net from 'node:net';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { db, getSettings, orderWithItems } from '../db.js';
import { stationTitle, resolveStation, naiveShopTs } from '../utils/helpers.js';

export const moneyText = n => Number(n || 0).toLocaleString('en-US');
export const lineText = (a, b, width = 42) => {
  const left = String(a);
  const right = String(b);
  const gap = Math.max(1, width - left.length - right.length);
  return left + ' '.repeat(gap) + right;
};

const RECEIPT_COLS = { 58: 32, 80: 42, A5: 42, A4: 48 };
const on = (v) => v === true || v === 'true' || v === '1';
const bool = (v, dflt) => (v === undefined || v === null || v === '' ? dflt : on(v));

/* Same default as client/src/receipt.js ALCOHOL_NOTE — the studio compares the
   downloaded sample against this wire text, so the two must not drift. */
const DEFAULT_ALCOHOL_NOTE = 'အရက်ပါဝင်သည် — အသက် ၁၈ နှစ်အောက် မရောင်းချရပါ';

/* Mirrors client/src/receipt.js readReceiptOptions — absent keys keep the
   pre-option receipt byte-for-byte (42 cols, detailed, 3 feed lines). */
export function receiptOptions(s = {}) {
  const rawPaper = String(s.receipt_printer_width ?? '80').trim().toUpperCase();
  const paper = RECEIPT_COLS[rawPaper] ? rawPaper : '80';
  const feedNum = Number(s.receipt_feed_lines);
  const feed = s.receipt_feed_lines === '' || s.receipt_feed_lines == null || !Number.isFinite(feedNum)
    ? 3 : Math.min(15, Math.max(0, Math.round(feedNum)));
  return {
    paper,
    cols: RECEIPT_COLS[paper],
    compact: s.receipt_template === 'compact',
    showTable: bool(s.receipt_show_table, true),
    showTax: bool(s.receipt_show_tax, true),
    showPayments: bool(s.receipt_show_payments, true),
    showPhone: bool(s.receipt_show_phone, true),
    feed,
    headerTitle: String(s.receipt_header_title || '').trim() || String(s.shop_name || 'POS').trim() || 'POS',
    tagline: String(s.receipt_tagline || '').trim(),
    alcoholNote: s.receipt_alcohol_note == null ? DEFAULT_ALCOHOL_NOTE : String(s.receipt_alcohol_note).trim(),
  };
}

export function buildReceiptText(orderId) {
  const o = orderWithItems(orderId);
  if (!o) throw new Error('Order မတွေ့ပါ');
  const s = getSettings();
  const ro = receiptOptions(s);
  const w = ro.cols;
  const isProforma = o.status === 'open';
  const tableName = o.table_id ? db.prepare('SELECT name FROM tables WHERE id = ?').get(o.table_id)?.name : '';
  const tax = isProforma ? Math.round(o.subtotal * Number(s.tax_rate || 0) / 100) : o.tax;
  const service = isProforma ? Math.round(o.subtotal * Number(s.service_rate || 0) / 100) : o.service;
  const total = isProforma ? (o.subtotal + tax + service) : o.total;

  const rows = [];
  rows.push(ro.headerTitle.toUpperCase());
  if (s.shop_name_en) rows.push(s.shop_name_en);
  if (ro.tagline) rows.push(ro.tagline);
  if (!ro.compact) {
    if (s.address) rows.push(s.address);
    if (ro.showPhone && s.phone) rows.push(`Tel: ${s.phone}`);
  }
  if (isProforma) {
    rows.push('='.repeat(w));
    rows.push('   *** CHECK BILL / UNPAID PROFORMA ***   ');
  }
  rows.push('-'.repeat(w));
  rows.push(lineText(`Order #${o.order_no}`, (o.closed_at || o.opened_at || '').slice(0, 16), w));
  rows.push(lineText(ro.showTable && tableName ? `Table: ${tableName}` : `Type: ${o.type}`, `Guests: ${o.guests}`, w));
  rows.push('-'.repeat(w));
  for (const it of o.items) {
    if (it.status === 'cancelled') continue;
    rows.push(lineText(`${it.name} x${it.qty}`, moneyText(Math.round(it.price * it.qty)), w));
    if (it.note && !ro.compact) rows.push(`  * ${it.note}`);
  }
  rows.push('-'.repeat(w));
  rows.push(lineText('Subtotal', moneyText(o.subtotal), w));
  if (o.discount) rows.push(lineText('Discount', '-' + moneyText(o.discount), w));
  if (ro.showTax && tax) rows.push(lineText('Tax', moneyText(tax), w));
  if (ro.showTax && service) rows.push(lineText('Service', moneyText(service), w));
  if (o.points_amount) rows.push(lineText(`Points (${o.points_used})`, '-' + moneyText(o.points_amount), w));
  rows.push(lineText(isProforma ? 'TOTAL DUE' : 'TOTAL', moneyText(total), w));
  if (!isProforma) {
    if (ro.showPayments) {
      const methods = o.payments.map(p => `${p.method_name || p.method}: ${moneyText(p.tendered || p.amount)}`).join('  ');
      if (methods) rows.push(methods);
      if (o.change_amount > 0) rows.push(lineText('Change / ပြန်အမ်း', moneyText(o.change_amount), w));
    }
  } else {
    rows.push('** NOT PAID YET - PROFORMA ONLY **');
  }
  rows.push('-'.repeat(w));
  if (o.items.some(it => it.status !== 'cancelled' && it.is_alcohol) && ro.alcoholNote) {
    rows.push(ro.alcoholNote);
  }
  rows.push(s.footer || '');
  rows.push('');
  return rows.join('\n') + '\n'.repeat(ro.feed);
}

export function buildKitchenText(orderId, station = 'kitchen') {
  const o = orderWithItems(orderId);
  if (!o) throw new Error('Order မတွေ့ပါ');
  const table = o.table_id ? db.prepare('SELECT name FROM tables WHERE id = ?').get(o.table_id)?.name : '';
  const rows = [`${stationTitle(station)} TICKET`, '-'.repeat(42), `#${o.order_no}  ${table || o.type}`, new Date().toLocaleString('en-GB'), '-'.repeat(42)];
  for (const it of o.items) {
    if (it.status !== 'cooking') continue;
    if ((it.station || 'kitchen') !== station) continue;
    rows.push(`${it.name}  x${it.qty}`);
    if (it.note) rows.push(`   >> ${it.note}`);
  }
  rows.push('-'.repeat(42), '');
  return rows.join('\n') + '\n\n\n';
}

export const SAMPLE_TABLE = 'VIP-1';
export const SAMPLE_GUESTS = 2;
export const SAMPLE_DISCOUNT = 400;
export const SAMPLE_KBZ = 2000;
export const SAMPLE_NOTE = 'အစပ်နည်းနည်း';
export const SAMPLE_ITEMS = [
  { name: 'ကြက်သားထမင်းကြော် (ကြက်ဥပါ)', qty: 1, price: 4500, note: SAMPLE_NOTE },
  { name: 'ရိုးရာလက်ဖက်ရည် (ချိုစိမ့်)', qty: 2, price: 1200 },
  { name: 'မြန်မာဒရော့ဖ်ဘီယာ (ဖန်ခွက်)', qty: 1, price: 3000, is_alcohol: 1 },
];

function sampleTotals(settings = {}) {
  const subtotal = SAMPLE_ITEMS.reduce((sum, it) => sum + it.price * it.qty, 0);
  const discount = SAMPLE_DISCOUNT;
  const taxable = subtotal - discount;
  const tax = Math.round(taxable * Number(settings.tax_rate || 0) / 100);
  const service = Math.round(taxable * Number(settings.service_rate || 0) / 100);
  const total = taxable + tax + service;
  const kbz = Math.min(SAMPLE_KBZ, total);
  const cash = total - kbz;
  const tendered = Math.ceil(cash / 1000) * 1000 + 2000;
  return { subtotal, discount, tax, service, total, kbz, tendered, change: tendered - cash };
}

/* The Test Print / sample receipt, byte-identical to client buildSampleText. */
export function buildSampleReceiptText(settings = {}) {
  const s = settings || {};
  const ro = receiptOptions(s);
  const w = ro.cols;
  const nowTs = naiveShopTs(Date.now());
  const stamp = nowTs.slice(0, 16);
  const orderNo = `${nowTs.slice(2, 10).replace(/-/g, '')}-018`;
  const t = sampleTotals(s);
  const rows = [];
  rows.push(String(ro.headerTitle || 'POS').toUpperCase());
  if (s.shop_name_en) rows.push(s.shop_name_en);
  if (ro.tagline) rows.push(ro.tagline);
  if (!ro.compact) {
    if (s.address) rows.push(s.address);
    if (ro.showPhone && s.phone) rows.push(`Tel: ${s.phone}`);
  }
  rows.push('-'.repeat(w));
  rows.push(lineText(`Order #${orderNo}`, stamp, w));
  rows.push(lineText(ro.showTable ? `Table: ${SAMPLE_TABLE}` : 'Type: dine_in', `Guests: ${SAMPLE_GUESTS}`, w));
  rows.push('-'.repeat(w));
  for (const it of SAMPLE_ITEMS) {
    rows.push(lineText(`${it.name} x${it.qty}`, moneyText(it.price * it.qty), w));
    if (it.note && !ro.compact) rows.push(`  * ${it.note}`);
  }
  rows.push('-'.repeat(w));
  rows.push(lineText('Subtotal', moneyText(t.subtotal), w));
  rows.push(lineText('Discount', '-' + moneyText(t.discount), w));
  if (ro.showTax && t.tax) rows.push(lineText('Tax', moneyText(t.tax), w));
  if (ro.showTax && t.service) rows.push(lineText('Service', moneyText(t.service), w));
  rows.push(lineText('TOTAL', moneyText(t.total), w));
  if (ro.showPayments) {
    rows.push(`ငွေသား (Cash): ${moneyText(t.tendered)}  KBZPay (KPay QR): ${moneyText(t.kbz)}`);
    if (t.change > 0) rows.push(lineText('Change / ပြန်အမ်း', moneyText(t.change), w));
  }
  rows.push('-'.repeat(w));
  if (ro.alcoholNote) rows.push(ro.alcoholNote);
  rows.push(s.footer || '');
  rows.push('');
  return rows.join('\n') + '\n'.repeat(ro.feed);
}

/* A thermal printer has no Myanmar glyph, so network receipts arrive as the same
   ESC/POS raster image the Bluetooth path writes: the browser draws the receipt and
   the server only relays bytes. Base64 keeps them intact through JSON. A malformed
   raster is refused rather than sent; only a request that carries no raster at all
   (an older cached client) still falls back to the plain text bytes. */
const RASTER_MAX_B64 = 6 * 1024 * 1024;
export function decodeRaster(raster) {
  if (typeof raster !== 'string' || !raster) return null;
  if (raster.length > RASTER_MAX_B64) throw new Error('Raster ပုံကြီးလွန်းပါသည်');
  const buf = Buffer.from(raster, 'base64');
  if (buf.length < 4 || buf[0] !== 0x1b || buf[1] !== 0x40) throw new Error('Raster ပုံစံ မမှန်ပါ');
  return buf;
}

export function runPrinter(text, raster) {
  const s = getSettings();
  const mode = s.printer_mode || 'browser';
  if (mode === 'network') {
    const host = s.printer_host;
    const port = Number(s.printer_port) || 9100;
    if (!host) return Promise.reject(new Error('Printer IP မထည့်ရသေးပါ'));
    let data;
    try {
      const img = decodeRaster(raster);
      data = img || Buffer.concat([Buffer.from([0x1b, 0x40]), Buffer.from(text, 'utf8'), Buffer.from([0x1d, 0x56, 0x00])]);
    } catch (e) { return Promise.reject(e); }
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host, port, timeout: 5000 }, () => {
        sock.end(data);
      });
      sock.on('close', resolve);
      sock.on('error', reject);
      sock.on('timeout', () => { sock.destroy(); reject(new Error('Printer ချိတ်ဆက်မှု timeout')); });
    });
  }
  if (mode === 'windows') {
    const file = path.join(os.tmpdir(), `pos-print-${crypto.randomUUID()}.txt`);
    fs.writeFileSync(file, text, 'utf8');
    const name = String(s.printer_name || '').replace(/[\r\n]/g, '').trim();
    const cmd = name
      ? 'Get-Content -LiteralPath $env:POS_PRINT_FILE -Encoding UTF8 | Out-Printer -Name $env:POS_PRINTER_NAME'
      : 'Get-Content -LiteralPath $env:POS_PRINT_FILE -Encoding UTF8 | Out-Printer';
    return new Promise((resolve, reject) => {
      let settled = false;
      const done = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        try { fs.unlinkSync(file); } catch {}
        err ? reject(err) : resolve();
      };
      const p = spawn('powershell.exe', ['-NoProfile', '-Command', cmd], {
        windowsHide: true,
        env: { ...process.env, POS_PRINT_FILE: file, POS_PRINTER_NAME: name }
      });
      const timer = setTimeout(() => {
        try { p.kill(); } catch {}
        done(new Error('Windows ပရင့်တာ timeout ဖြစ်သွားပါသည်'));
      }, 15000);
      let err = '';
      p.stderr.on('data', d => { err += d.toString(); });
      p.on('error', e => done(e));
      p.on('close', code => done(code === 0 ? null : new Error(err || `Print failed (${code})`)));
    });
  }
  return Promise.reject(new Error('Printer mode ကို Settings မှာ ရွေးပါ'));
}
