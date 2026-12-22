import { api } from './api.js';
import {
  buildReceiptModel, buildKitchenModel, thresholdToBitmap, bitmapToEscpos, paperDotWidth,
} from './receiptRaster.js';

/* Browser-side: draw the receipt/kitchen block model onto an offscreen <canvas> at
   the printer's native dot width using the bundled Myanmar-capable font, then pack the
   pixels into ESC/POS raster bytes. Canvas fillText shapes Burmese through the platform
   text stack — exactly what the printer cannot do. Returns a Uint8Array ready to write. */

const STACK = '"Noto Sans Myanmar","Padauk","Pyidaungsu","Myanmar Text",sans-serif';
const SCALE = { xs: 0.74, sm: 0.88, md: 1.0, lg: 1.26, xl: 1.55 };

function wrap(ctx, text, maxW) {
  const s = text === null || text === undefined ? '' : String(text);
  if (!s) return [];
  if (ctx.measureText(s).width <= maxW) return [s];
  const tokens = s.split(/(\s+)/);
  const first = [];
  let line = '';
  for (const tk of tokens) {
    const test = line + tk;
    if (ctx.measureText(test).width > maxW && line.trim()) { first.push(line.replace(/\s+$/, '')); line = tk.replace(/^\s+/, ''); } else { line = test; }
  }
  if (line.replace(/\s+$/, '')) first.push(line.replace(/\s+$/, ''));
  const out = [];
  for (let ln of first) {
    while (ctx.measureText(ln).width > maxW && Array.from(ln).length > 1) {
      const chars = Array.from(ln);
      let acc = ''; let n = 0;
      for (const c of chars) { if (acc && ctx.measureText(acc + c).width > maxW) break; acc += c; n += 1; }
      out.push(acc); ln = chars.slice(n).join('');
    }
    if (ln) out.push(ln);
  }
  return out.length ? out : [''];
}

async function loadLogo(src) {
  if (!src) return null;
  return new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = src; });
}

async function ensureMyanmarFont(base) {
  try {
    if (typeof document !== 'undefined' && document.fonts) {
      await Promise.all([400, 700, 800].map((w) => document.fonts.load(`${w} ${base}px "Noto Sans Myanmar"`)));
      await document.fonts.ready;
    }
  } catch { /* font load API unavailable — system Myanmar fallback still shapes */ }
}

export async function renderReceiptRaster({ order, settings, t, kind = 'receipt', ticket }) {
  const model = kind === 'kitchen' ? buildKitchenModel({ ticket, t }) : buildReceiptModel({ order, settings, t });
  const W = paperDotWidth(model.paper || settings?.receipt_printer_width);
  const base = Math.round(W * 0.055);
  const margin = Math.round(W * 0.02);
  const maxW = W - margin * 2;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = 3800;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, 3800);
  await ensureMyanmarFont(base);

  const needLogo = model.blocks.some((b) => b.b === 'logo');
  const logo = needLogo ? await loadLogo(settings?.logo_url) : null;

  ctx.fillStyle = '#000';
  let y = Math.round(base * 0.6);
  for (const blk of model.blocks) {
    if (blk.b === 'logo') {
      if (logo && logo.width && logo.height) {
        const lw = Math.min(maxW, Math.round(W * 0.42));
        const lh = Math.round((lw * logo.height) / logo.width);
        ctx.drawImage(logo, Math.round((W - lw) / 2), y, lw, lh);
        y += lh + Math.round(base * 0.3);
      }
      continue;
    }
    if (blk.b === 'divider') {
      ctx.strokeStyle = '#000'; ctx.lineWidth = 1; ctx.setLineDash([6, 4]);
      const yy = y + Math.round(base * 0.22);
      ctx.beginPath(); ctx.moveTo(margin, yy); ctx.lineTo(W - margin, yy); ctx.stroke();
      ctx.setLineDash([]);
      y += Math.round(base * 0.7);
      continue;
    }
    if (blk.b === 'gap') { y += blk.h || base; continue; }

    const size = Math.max(12, Math.round(base * (SCALE[blk.size] || 1)));
    const lh = Math.round(size * 1.85);
    ctx.font = `${blk.weight || 400} ${size}px ${STACK}`;
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#000';

    if (blk.b === 'text') {
      const indent = blk.indent ? Math.round(size * 0.8) : 0;
      if (blk.align === 'center') {
        const lines = wrap(ctx, blk.text, maxW);
        ctx.textAlign = 'center';
        for (const ln of lines) { ctx.fillText(ln, W / 2, y); y += lh; }
      } else {
        const lines = wrap(ctx, blk.text, maxW - indent);
        ctx.textAlign = 'left';
        for (const ln of lines) { ctx.fillText(ln, margin + indent, y); y += lh; }
      }
      continue;
    }
    if (blk.b === 'row') {
      const right = String(blk.right ?? '');
      ctx.textAlign = 'right';
      const rW = right ? ctx.measureText(right).width : 0;
      const leftMax = Math.max(Math.round(maxW * 0.4), maxW - rW - Math.round(size * 0.7));
      const lines = wrap(ctx, blk.left, leftMax);
      const top = y;
      ctx.textAlign = 'left';
      for (const ln of lines) { ctx.fillText(ln, margin, y); y += lh; }
      if (right) { ctx.textAlign = 'right'; ctx.fillText(right, W - margin, top); }
      if (!lines.length && right) y += lh;
    }
  }

  const H = Math.min(3800, Math.max(base * 2, y + Math.round(base * 0.4)));
  const img = ctx.getImageData(0, 0, W, H);
  const bm = thresholdToBitmap(img.data, W, H);
  return bitmapToEscpos(bm, W, H, { bytesPerRow: Math.ceil(W / 8), rowsPerBlock: 240, feedLines: model.feed || 3 });
}

const toBase64 = (u8) => {
  let bin = '';
  for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
  return btoa(bin);
};

/* LAN printers take the same raster image as Bluetooth: the server has no Myanmar
   shaping either, so it only relays these bytes to port 9100. `url`/`body` stay at the
   call site because receipt, kitchen ticket and the studio sample use different routes. */
export async function printReceiptViaNetwork({ url, body = {}, order, settings, t, kind = 'receipt', ticket }) {
  const bytes = await renderReceiptRaster({ order, settings, t, kind, ticket });
  return api(url, { method: 'POST', body: JSON.stringify({ ...body, raster: toBase64(bytes) }) });
}
