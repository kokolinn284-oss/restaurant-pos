import { readReceiptOptions } from './receipt.js';
import { shopDateTime } from './time.js';
import { METHOD_KEY } from './api.js';

/* ESC/POS receipt/kitchen rendered as a RASTER BIT IMAGE instead of text bytes.
   Thermal printers have no Myanmar glyph and no complex-script shaping, so the old
   raw-UTF-8 path garbles Burmese. The browser shapes Burmese correctly (bundled
   Noto Sans Myanmar), so we lay out the same blocks a canvas renderer can draw and
   pack the resulting 1-bit bitmap into GS v 0 raster commands. Model + packing live
   here (no DOM) so they are unit-testable; the canvas fill lives in receiptImage.js. */

const amt = (n) => Number(n || 0).toLocaleString('en-US');

export const DOT_WIDTH = { 58: 384, 80: 576, A5: 576, A4: 576 };
export const paperDotWidth = (paper) => DOT_WIDTH[String(paper || '').trim().toUpperCase()] || 384;

function nowHM() {
  try {
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Yangon', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  } catch { return ''; }
}

/* Block vocabulary the renderer understands:
   {b:'logo', src} | {b:'text', text, align, size, weight, indent}
   {b:'row', left, right, size, weight} | {b:'divider'} | {b:'gap', h} */
export function buildReceiptModel({ order, settings, t = (x) => x }) {
  const o = readReceiptOptions(settings || {});
  const B = [];
  const isProforma = order.status === 'open';
  const items = (order.items || []).filter((i) => i.status !== 'cancelled');
  const typeLabel = order.type === 'dine_in'
    ? (o.showTable && order.table_name ? order.table_name : t('စားပွဲ'))
    : order.type === 'delivery' ? t('ပို့ဆောင်') : t('ပါဆယ်');

  if (o.showLogo && settings?.logo_url) B.push({ b: 'logo', src: settings.logo_url });
  B.push({ b: 'text', text: String(o.headerTitle || settings?.shop_name || 'POS').toUpperCase(), align: 'center', size: 'lg', weight: 800 });
  if (settings?.shop_name_en) B.push({ b: 'text', text: settings.shop_name_en, align: 'center', size: 'sm' });
  if (o.tagline) B.push({ b: 'text', text: o.tagline, align: 'center', size: 'xs' });
  if (!o.compact && settings?.address) B.push({ b: 'text', text: settings.address, align: 'center', size: 'xs' });
  if (!o.compact && o.showPhone && settings?.phone) B.push({ b: 'text', text: `☎ ${settings.phone}`, align: 'center', size: 'xs' });
  if (isProforma) B.push({ b: 'text', text: t('** ငွေမရှင်းရသေးပါ (ကြိုတင်ဘေလ်) **'), align: 'center', size: 'sm', weight: 800 });

  B.push({ b: 'divider' });
  B.push({ b: 'row', left: `${t('Order')} #${order.order_no}`, right: shopDateTime(order.closed_at || order.opened_at || ''), size: 'sm' });
  if (o.showStaff && order.staff_name) B.push({ b: 'row', left: t('ဝန်ထမ်း'), right: order.staff_name, size: 'sm' });
  if (o.showCustomer && order.member_name) B.push({ b: 'row', left: t('အဖွဲ့ဝင်'), right: order.member_name, size: 'sm' });
  B.push({ b: 'row', left: t('အမျိုးအစား'), right: typeLabel, size: 'sm' });

  B.push({ b: 'divider' });
  for (const it of items) {
    B.push({ b: 'row', left: `${it.is_alcohol ? '18+ ' : ''}${t(it.name)}`, right: amt(Math.round(it.price * it.qty)), size: 'md' });
    const sub = [`× ${it.qty}`];
    if (!o.compact && it.modifiers?.length) sub.push(it.modifiers.map((m) => m.name).join(', '));
    B.push({ b: 'text', text: sub.join('  ·  '), align: 'left', size: 'xs', indent: true });
    if (!o.compact && it.note) B.push({ b: 'text', text: `* ${it.note}`, align: 'left', size: 'xs', indent: true });
  }

  B.push({ b: 'divider' });
  B.push({ b: 'row', left: t('စုစုပေါင်း'), right: amt(order.subtotal), size: 'sm' });
  if (order.discount > 0) B.push({ b: 'row', left: t('လျော့ငွေ'), right: '-' + amt(order.discount), size: 'sm' });
  if (o.showTax && order.tax > 0) B.push({ b: 'row', left: t('အခွန်'), right: amt(order.tax), size: 'sm' });
  if (o.showTax && order.service > 0) B.push({ b: 'row', left: t('ဝန်ဆောင်ခ'), right: amt(order.service), size: 'sm' });
  if (order.points_amount > 0) B.push({ b: 'row', left: `${t('အမှတ် အသုံးပြု')} (${order.points_used})`, right: '-' + amt(order.points_amount), size: 'sm' });
  B.push({ b: 'row', left: t('ကျသင့်ငွေ'), right: amt(order.total), size: 'lg', weight: 800 });
  if (o.showPayments) {
    for (const p of (order.payments || [])) {
      const label = t(p.method_name || METHOD_KEY[p.method] || p.method);
      const val = p.tendered && p.tendered > p.amount ? p.tendered : p.amount;
      B.push({ b: 'row', left: label, right: amt(val), size: 'sm' });
    }
    if (order.change_amount > 0) B.push({ b: 'row', left: t('ပြန်အမ်းငွေ'), right: amt(order.change_amount), size: 'sm' });
  }
  B.push({ b: 'divider' });
  if (settings?.footer) B.push({ b: 'text', text: settings.footer, align: 'center', size: 'xs' });
  if (items.some((i) => i.is_alcohol) && o.alcoholNote) B.push({ b: 'text', text: t(o.alcoholNote), align: 'center', size: 'xs' });

  return { blocks: B, paper: o.paper, feed: o.feed };
}

export function buildKitchenModel({ ticket, t = (x) => x }) {
  const h = ticket?.header || {};
  const items = ticket?.items || [];
  const o = readReceiptOptions(ticket?.settings || {});
  const where = h.type === 'dine_in' ? (h.table_name || t('စားပွဲ')) : h.type === 'delivery' ? t('ပို့ဆောင်') : t('ပါဆယ်');
  const B = [];
  B.push({ b: 'text', text: `${t('မီးဖို')} TICKET`, align: 'center', size: 'md', weight: 800 });
  B.push({ b: 'divider' });
  B.push({ b: 'row', left: `#${h.order_no || ''}`, right: where, size: 'md', weight: 800 });
  B.push({ b: 'text', text: nowHM(), align: 'center', size: 'xs' });
  B.push({ b: 'divider' });
  for (const it of items) {
    B.push({ b: 'row', left: t(it.name), right: `× ${it.qty}`, size: 'md' });
    if (it.note) B.push({ b: 'text', text: `>> ${it.note}`, align: 'left', size: 'xs', indent: true });
  }
  B.push({ b: 'divider' });
  return { blocks: B, paper: o.paper, feed: 2 };
}

/* RGBA bytes (canvas getImageData) → 1-bit row-major bitmap (1 = black dot). */
export function thresholdToBitmap(rgba, W, H, cutoff = 150) {
  const bm = new Uint8Array(W * H);
  for (let i = 0, p = 0; p < W * H; i += 4, p += 1) {
    const a = rgba[i + 3];
    const lum = rgba[i] * 0.299 + rgba[i + 1] * 0.587 + rgba[i + 2] * 0.114;
    bm[p] = a >= 128 && lum < cutoff ? 1 : 0;
  }
  return bm;
}

/* 1-bit bitmap → ESC/POS stream: ESC @, one or more GS v 0 raster blocks
   (split by rowsPerBlock so firmware with small raster buffers keeps up), then
   feed lines + GS V 0 full cut. bits are packed MSB-first within each byte.
   When opt.skipBlankRows is true, consecutive all-white rows are collapsed into
   ESC J n (dot feed) commands, cutting BLE packet volume dramatically. */
export function bitmapToEscpos(bitmap, W, H, opt = {}) {
  const bpr = opt.bytesPerRow ?? Math.ceil(W / 8);
  const rpb = opt.rowsPerBlock ?? 240;
  const feedLines = opt.feedLines ?? 3;
  const skipBlankRows = !!opt.skipBlankRows;
  const parts = [new Uint8Array([0x1b, 0x40])];

  const isBlankRow = (sy) => {
    const start = sy * W;
    for (let x = 0; x < W; x += 1) {
      if (bitmap[start + x]) return false;
    }
    return true;
  };

  const pushRasterRun = (rStart, rEnd) => {
    for (let r0 = rStart; r0 < rEnd; r0 += rpb) {
      const rh = Math.min(rpb, rEnd - r0);
      parts.push(new Uint8Array([0x1d, 0x76, 0x30, 0x00, bpr & 0xff, (bpr >> 8) & 0xff, rh & 0xff, (rh >> 8) & 0xff]));
      const data = new Uint8Array(bpr * rh);
      for (let ry = 0; ry < rh; ry += 1) {
        const sy = r0 + ry;
        for (let bx = 0; bx < bpr; bx += 1) {
          let byte = 0;
          for (let b = 0; b < 8; b += 1) {
            const x = bx * 8 + b;
            if (x < W && bitmap[sy * W + x]) byte |= (0x80 >> b);
          }
          data[ry * bpr + bx] = byte;
        }
      }
      parts.push(data);
    }
  };

  if (!skipBlankRows) {
    pushRasterRun(0, H);
  } else {
    let y = 0;
    const MIN_BLANK_RUN = 4; // collapse white gaps >= 4 dots into ESC J dot-feeds for faster BLE prints
    while (y < H) {
      if (isBlankRow(y)) {
        let blankEnd = y + 1;
        while (blankEnd < H && isBlankRow(blankEnd)) blankEnd += 1;
        const run = blankEnd - y;
        if (run >= MIN_BLANK_RUN) {
          // Avoid emitting trailing blank dot-feeds right before the explicit feedLines tail.
          if (blankEnd < H) {
            let left = run;
            while (left > 0) {
              const step = Math.min(255, left);
              parts.push(new Uint8Array([0x1b, 0x4a, step]));
              left -= step;
            }
          }
          y = blankEnd;
          continue;
        }
      }
      let inkEnd = y + 1;
      while (inkEnd < H) {
        if (isBlankRow(inkEnd)) {
          let bEnd = inkEnd + 1;
          while (bEnd < H && isBlankRow(bEnd)) bEnd += 1;
          if (bEnd - inkEnd >= MIN_BLANK_RUN) break;
          inkEnd = bEnd;
        } else {
          inkEnd += 1;
        }
      }
      pushRasterRun(y, inkEnd);
      y = inkEnd;
    }
  }

  const tail = [0x0a];
  for (let i = 0; i < feedLines; i += 1) tail.push(0x0a);
  tail.push(0x1d, 0x56, 0x00);
  parts.push(Uint8Array.from(tail));
  const total = parts.reduce((s, c) => s + c.length, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of parts) { out.set(c, o); o += c.length; }
  return out;
}
