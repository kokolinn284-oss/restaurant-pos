import { shopDateTime } from './time.js';

/* One option contract for every receipt surface: the on-screen Receipt component,
   the browser print route, the downloadable sample and the server ESC/POS text.
   Each option is a flat string setting (settings table stores strings) and every
   reader coerces; an absent key behaves exactly like the app did before options. */

const on = (v) => v === true || v === 'true' || v === '1';
const bool = (v, dflt) => (v === undefined || v === null || v === '' ? dflt : on(v));

/* The statutory warning shops print when a bill contains liquor. Owner may replace
   the wording from the Printer page; a stored empty string suppresses it entirely.
   Absent (never edited) keeps this text so existing shops print unchanged. */
export const ALCOHOL_NOTE = 'အရက်ပါဝင်သည် — အသက် ၁၈ နှစ်အောက် မရောင်းချရပါ';

export const PAPER = {
  58: { cols: 32, css: '58mm' },
  80: { cols: 42, css: '80mm' },
  A5: { cols: 42, css: '148mm' },
  A4: { cols: 48, css: '190mm' },
};
const PAGE = { 58: '58mm auto', 80: '80mm auto', A5: 'A5 portrait', A4: 'A4 portrait' };
const FONT = { small: '11.5px', large: '14px' };
const GAP = { tight: '1.3', relaxed: '1.75' };
const INK = { light: '#3a3a3a', dark: '#000' };

export function readReceiptOptions(s = {}) {
  const rawPaper = String(s.receipt_printer_width ?? '80').trim().toUpperCase();
  const paper = PAPER[rawPaper] ? rawPaper : '80';
  const fontKey = s.receipt_font_size === 'small' || s.receipt_font_size === 'large' ? s.receipt_font_size : 'normal';
  const gapKey = s.receipt_line_spacing === 'tight' || s.receipt_line_spacing === 'relaxed' ? s.receipt_line_spacing : 'normal';
  const darknessKey = s.receipt_text_darkness === 'light' || s.receipt_text_darkness === 'dark' ? s.receipt_text_darkness : 'normal';
  const feedNum = Number(s.receipt_feed_lines);
  const feed = s.receipt_feed_lines === '' || s.receipt_feed_lines == null || !Number.isFinite(feedNum)
    ? 3 : Math.min(15, Math.max(0, Math.round(feedNum)));
  return {
    paper,
    cols: PAPER[paper].cols,
    cssWidth: PAPER[paper].css,
    compact: s.receipt_template === 'compact',
    showTable: bool(s.receipt_show_table, true),
    showStaff: bool(s.receipt_show_staff, true),
    showCustomer: bool(s.receipt_show_customer, true),
    showTax: bool(s.receipt_show_tax, true),
    showPayments: bool(s.receipt_show_payments, true),
    showPhone: bool(s.receipt_show_phone, true),
    showLogo: on(s.receipt_show_logo),
    fontKey,
    gapKey,
    darknessKey,
    fontSize: FONT[fontKey] || null,
    lineHeight: GAP[gapKey] || null,
    ink: INK[darknessKey] || null,
    feed,
    autoPrint: on(s.receipt_auto_print),
    headerTitle: String(s.receipt_header_title || '').trim() || String(s.shop_name || '').trim(),
    tagline: String(s.receipt_tagline || '').trim(),
    alcoholNote: s.receipt_alcohol_note == null ? ALCOHOL_NOTE : String(s.receipt_alcohol_note).trim(),
  };
}

/* Inline custom properties on .receipt-sheet. Defaults stay out of the style
   attribute (the CSS fallbacks carry them) so an untouched shop renders as before. */
export function receiptVars(o) {
  const v = { '--r-width': o.cssWidth };
  if (o.fontSize) v['--r-font'] = o.fontSize;
  if (o.lineHeight) v['--r-gap'] = o.lineHeight;
  if (o.ink) v['--r-ink'] = o.ink;
  if (o.feed !== 3) v['--r-lines'] = String(o.feed);
  return v;
}

export const SAMPLE_TABLE = 'VIP-1';
export const SAMPLE_STAFF = 'မခင်';
export const SAMPLE_MEMBER = 'ဦးအောင်';
export const SAMPLE_GUESTS = 2;
export const SAMPLE_DISCOUNT = 400;
export const SAMPLE_KBZ = 2000;
export const SAMPLE_NOTE = 'အစပ်နည်းနည်း';
export const SAMPLE_ADDON = 'ကြက်ဥပြုတ်';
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
  return { subtotal, discount, tax, service, total, kbz, cash, tendered, change: tendered - cash };
}

export function sampleOrder(settings = {}, nowMs = Date.now()) {
  const t = sampleTotals(settings);
  const iso = new Date(nowMs).toISOString();
  const ymd = shopDateTime(iso).slice(2, 10).replace(/-/g, '');
  return {
    id: 0,
    order_no: `${ymd}-018`,
    status: 'paid',
    type: 'dine_in',
    table_id: 1,
    guests: SAMPLE_GUESTS,
    staff_name: SAMPLE_STAFF,
    member_name: SAMPLE_MEMBER,
    opened_at: iso,
    closed_at: iso,
    items: SAMPLE_ITEMS.map((it, i) => ({
      id: i + 1, name: it.name, qty: it.qty, price: it.price, status: 'served',
      is_alcohol: it.is_alcohol ? 1 : 0, note: it.note || '',
      modifiers: i === 0 ? [{ id: 1, name: SAMPLE_ADDON, price: 0 }] : [],
    })),
    subtotal: t.subtotal,
    discount: t.discount,
    tax: t.tax,
    service: t.service,
    points_used: 0,
    points_amount: 0,
    total: t.total,
    payments: [
      { id: 1, method: 'cash', method_name: 'ငွေသား (Cash)', amount: t.cash, tendered: t.tendered },
      { id: 2, method: 'kbzpay', method_name: 'KBZPay (KPay QR)', amount: t.kbz },
    ],
    change_amount: t.change,
  };
}

const num = (n) => Number(n || 0).toLocaleString('en-US');
const padLine = (a, b, width) => {
  const left = String(a);
  const right = String(b);
  return left + ' '.repeat(Math.max(1, width - left.length - right.length)) + right;
};

/* Client mirror of server/services/printer.js buildSampleReceiptText — the
   downloaded file and /api/print/test must be the same bytes. */
export function buildSampleText(settings = {}, nowMs = Date.now()) {
  const s = settings || {};
  const o = readReceiptOptions(s);
  const w = o.cols;
  const bill = sampleOrder(s, nowMs);
  const t = sampleTotals(s);
  const rows = [];
  rows.push(String(o.headerTitle || 'POS').toUpperCase());
  if (s.shop_name_en) rows.push(s.shop_name_en);
  if (o.tagline) rows.push(o.tagline);
  if (!o.compact) {
    if (s.address) rows.push(s.address);
    if (o.showPhone && s.phone) rows.push(`Tel: ${s.phone}`);
  }
  rows.push('-'.repeat(w));
  rows.push(padLine(`Order #${bill.order_no}`, shopDateTime(bill.closed_at), w));
  rows.push(padLine(o.showTable ? `Table: ${SAMPLE_TABLE}` : 'Type: dine_in', `Guests: ${SAMPLE_GUESTS}`, w));
  rows.push('-'.repeat(w));
  for (const it of SAMPLE_ITEMS) {
    rows.push(padLine(`${it.name} x${it.qty}`, num(it.price * it.qty), w));
    if (it.note && !o.compact) rows.push(`  * ${it.note}`);
  }
  rows.push('-'.repeat(w));
  rows.push(padLine('Subtotal', num(t.subtotal), w));
  rows.push(padLine('Discount', '-' + num(t.discount), w));
  if (o.showTax && t.tax) rows.push(padLine('Tax', num(t.tax), w));
  if (o.showTax && t.service) rows.push(padLine('Service', num(t.service), w));
  rows.push(padLine('TOTAL', num(t.total), w));
  if (o.showPayments) {
    rows.push(`ငွေသား (Cash): ${num(t.tendered)}  KBZPay (KPay QR): ${num(t.kbz)}`);
    if (t.change > 0) rows.push(padLine('Change / ပြန်အမ်း', num(t.change), w));
  }
  rows.push('-'.repeat(w));
  if (o.alcoholNote) rows.push(o.alcoholNote);
  rows.push(s.footer || '');
  rows.push('');
  return rows.join('\n') + '\n'.repeat(o.feed);
}

/* @page cannot read a CSS custom property, so the paper size lives in its own
   single style tag and everything else rides inline on .receipt-sheet. */
export function applyPrintPage(paper) {
  const size = PAGE[paper] || PAGE[80];
  let el = document.getElementById('pos-receipt-page');
  if (!el) {
    el = document.createElement('style');
    el.id = 'pos-receipt-page';
    document.head.appendChild(el);
  }
  el.textContent = `@page { size: ${size}; margin: 4mm; }`;
}

export function printReceiptSheet(settings) {
  applyPrintPage(readReceiptOptions(settings || {}).paper);
  window.print();
}

export function downloadSampleReceipt(settings = {}) {
  const text = buildSampleText(settings);
  const stamp = shopDateTime(new Date().toISOString()).replace(/[-: ]/g, '').slice(0, 12);
  const blob = new Blob(['\ufeff' + text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `receipt-sample-${stamp}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
