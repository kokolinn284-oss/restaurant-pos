/* Unit test for the BLE raster print path — the pure, DOM-free half of the fix
   (client/src/receiptRaster.js). Proves the Burmese receipt no longer goes to the
   printer as raw UTF-8 text but is laid out into blocks and packed into ESC/POS
   GS v 0 raster bit-image commands. Canvas glyph rendering itself is browser-only
   and verified on a real phone/printer; this test locks the byte-level contract.

   Usage: node scripts/test-receipt-image.mjs
*/
import {
  buildReceiptModel, buildKitchenModel, thresholdToBitmap, bitmapToEscpos, paperDotWidth,
} from '../client/src/receiptRaster.js';
import { ALCOHOL_NOTE, buildSampleText } from '../client/src/receipt.js';

let pass = 0; let fail = 0;
const check = (label, cond, detail = '') => {
  if (cond) { pass += 1; console.log(`PASS ${label}`); }
  else { fail += 1; console.log(`FAIL ${label}${detail ? ' :: ' + detail : ''}`); }
};
const hex = (a) => Array.from(a).map((b) => b.toString(16).padStart(2, '0')).join(' ');
const findRow = (blocks, leftStart) => blocks.find((b) => b.b === 'row' && String(b.left).startsWith(leftStart));

/* ---------- dot width map ---------- */
check('58mm -> 384 dots', paperDotWidth('58') === 384, String(paperDotWidth('58')));
check('80mm -> 576 dots', paperDotWidth('80') === 576, String(paperDotWidth('80')));
check('A4 maps to 80mm width', paperDotWidth('A4') === 576, String(paperDotWidth('A4')));
check('unknown paper defaults to 384', paperDotWidth('weird') === 384, String(paperDotWidth('weird')));

/* ---------- threshold ---------- */
{
  const rgba = new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]); // 2x1 white,black
  const bm = thresholdToBitmap(rgba, 2, 1);
  check('threshold white->0 black->1', bm[0] === 0 && bm[1] === 1, hex(bm));
}

/* ---------- packer: header + MSB bit order + cut tail ---------- */
{
  // 8 wide x 2 tall, fully black -> two 0xFF rows, one GS v 0 block
  const bm = new Uint8Array(16).fill(1);
  const out = bitmapToEscpos(bm, 8, 2, { feedLines: 1 });
  const isInit = out[0] === 0x1b && out[1] === 0x40;
  const hdr = hex(out.subarray(2, 10)) === '1d 76 30 00 01 00 02 00';
  const data = out[10] === 0xff && out[11] === 0xff;
  const cutTail = out[out.length - 3] === 0x1d && out[out.length - 2] === 0x56 && out[out.length - 1] === 0x00;
  check('packer emits ESC @ + GS v 0 header + cut', isInit && hdr && data && cutTail, hex(out.subarray(0, 12)));
}
{
  // 8x1, black dots at both ends -> 0x81 (MSB first)
  const bm = new Uint8Array([1, 0, 0, 0, 0, 0, 0, 1]);
  const out = bitmapToEscpos(bm, 8, 1, { feedLines: 0 });
  check('raster packs bits MSB-first', out[10] === 0x81, `byte=${out[10].toString(16)}`);
}
{
  // 300 rows split into 240 + 60 blocks
  const W = 8; const H = 300; const bpr = 1;
  const bm = new Uint8Array(W * H); // all white (0) — still must emit two blocks
  const out = bitmapToEscpos(bm, W, H, { rowsPerBlock: 240, feedLines: 0 });
  let blocks = 0; const blockRows = [];
  for (let i = 0; i + 8 <= out.length; i += 1) {
    if (out[i] === 0x1d && out[i + 1] === 0x76 && out[i + 2] === 0x30) { blocks += 1; blockRows.push(out[i + 6] | (out[i + 7] << 8)); i += 7 + bpr * blockRows[blockRows.length - 1]; }
  }
  check('tall image splits into 2 GS v 0 blocks of 240+60', blocks === 2 && blockRows[0] === 240 && blockRows[1] === 60, `blocks=${blocks} rows=${blockRows.join(',')}`);
}

/* ---------- receipt model ---------- */
{
  const order = {
    id: 1, order_no: '20261222-001', status: 'paid', type: 'dine_in', guests: 2,
    staff_name: 'မခင်', member_name: 'ဦးအောင်', closed_at: '2026-12-22T03:10:00Z',
    items: [{ id: 1, name: 'ကြက်သားထမင်းကြော်', qty: 2, price: 1500, status: 'served', note: 'အစပ်နည်း', modifiers: [{ name: 'ကြက်ဥ' }], is_alcohol: 0 }],
    subtotal: 3000, discount: 0, tax: 0, service: 0, total: 3000,
    payments: [{ id: 1, method: 'cash', method_name: 'ငွေသား (Cash)', amount: 3000, tendered: 5000 }], change_amount: 2000,
  };
  const m = buildReceiptModel({ order, settings: { receipt_printer_width: '58', shop_name: 'ဆိုင်ကြီး', footer: 'ကျေးဇူးတင်သည်' }, t: (x) => x });
  const itemRow = findRow(m.blocks, 'ကြက်သားထမင်းကြော်');
  const totalRow = findRow(m.blocks, 'ကျသင့်ငွေ');
  const chgRow = findRow(m.blocks, 'ပြန်အမ်းငွေ');
  const ordRow = findRow(m.blocks, 'Order');
  const payRow = findRow(m.blocks, 'ငွေသား');
  check('receipt model item row uses grouped number', !!itemRow && itemRow.right === '3,000', itemRow ? itemRow.right : 'missing');
  check('receipt model totals row right-aligned', !!totalRow && totalRow.right === '3,000', JSON.stringify(totalRow));
  check('receipt model change row present', !!chgRow && chgRow.right === '2,000', JSON.stringify(chgRow));
  check('receipt model order + payment rows present', !!ordRow && String(ordRow.right).includes('20261222-001') || (ordRow && ordRow.left.includes('001')) && !!payRow, `${!!ordRow}/${!!payRow}`);
  check('receipt model carries Burmese labels (no mojibake keys)', m.blocks.some((b) => b.b === 'text' && String(b.text).includes('ကြေးဇူး')) || m.blocks.some((b) => b.left === 'စုစုပေါင်း'), 'labels');
  check('receipt model reports paper + feed', m.paper === '58' && m.feed === 3, `paper=${m.paper} feed=${m.feed}`);
}

/* ---------- owner-editable alcohol note (client/src/receipt.js readReceiptOptions) ---------- */
{
  const base = {
    id: 2, order_no: '20261222-002', status: 'paid', type: 'takeaway',
    items: [{ id: 1, name: 'Beer', qty: 1, price: 1000, status: 'served', is_alcohol: 1 }],
    subtotal: 1000, discount: 0, tax: 0, service: 0, total: 1000, payments: [], change_amount: 0,
  };
  const noteBlocks = (settings, alcohol = 1) => {
    const order = { ...base, items: [{ ...base.items[0], is_alcohol: alcohol }] };
    const m = buildReceiptModel({ order, settings, t: (x) => x });
    return m.blocks.filter((b) => b.b === 'text' && (b.text.includes('အရက်') || b.text.includes('Rakinee') || b.text.includes('No alcohol')));
  };
  const dflt = noteBlocks({ receipt_printer_width: '58' });
  check('unset note prints the statutory Burmese wording',
    dflt.length === 1 && dflt[0].text === ALCOHOL_NOTE, JSON.stringify(dflt.map((b) => b.text)));
  const own = noteBlocks({ receipt_alcohol_note: 'Rakinee — 21+ only' });
  check('owner wording replaces the default verbatim',
    own.length === 1 && own[0].text === 'Rakinee — 21+ only', JSON.stringify(own.map((b) => b.text)));
  const off = noteBlocks({ receipt_alcohol_note: '' });
  check('empty note suppresses the line entirely', off.length === 0, JSON.stringify(off.map((b) => b.text)));
  const blank = noteBlocks({ receipt_alcohol_note: '   ' });
  check('whitespace-only note counts as suppressed', blank.length === 0, JSON.stringify(blank.map((b) => b.text)));
  const sober = noteBlocks({ receipt_printer_width: '58' }, 0);
  check('bill without alcohol never prints the note', sober.length === 0, JSON.stringify(sober.map((b) => b.text)));
  check('sample text mirrors the same option',
    buildSampleText({ receipt_alcohol_note: 'No alcohol here' }).includes('No alcohol here')
    && !buildSampleText({ receipt_alcohol_note: '' }).includes('Alcohol'), 'sample');
}

/* ---------- shop phone line (receipt_show_phone) ---------- */
{
  const order = {
    id: 3, order_no: '20261222-003', status: 'paid', type: 'dine_in',
    items: [{ id: 1, name: 'Tea', qty: 1, price: 800, status: 'served' }],
    subtotal: 800, discount: 0, tax: 0, service: 0, total: 800, payments: [], change_amount: 0,
  };
  const phoneBlocks = (settings) => buildReceiptModel({ order, settings: { phone: '09-4500223344', ...settings }, t: (x) => x })
    .blocks.filter((b) => b.b === 'text' && String(b.text).includes('☎'));
  check('unset prints the shop phone (default on)',
    phoneBlocks({}).length === 1 && phoneBlocks({})[0].text.includes('09-4500223344'), JSON.stringify(phoneBlocks({}).map((b) => b.text)));
  check('"false" hides the shop phone', phoneBlocks({ receipt_show_phone: 'false' }).length === 0, 'off');
  check('"true" keeps the shop phone', phoneBlocks({ receipt_show_phone: 'true' }).length === 1, 'on');
  check('compact template drops the phone regardless of the flag',
    phoneBlocks({ receipt_template: 'compact' }).length === 0
    && phoneBlocks({ receipt_template: 'compact', receipt_show_phone: 'true' }).length === 0, 'compact');
  check('sample text honours the shop phone flag',
    buildSampleText({ phone: '09-4500223344' }).includes('Tel: 09-4500223344')
    && !buildSampleText({ phone: '09-4500223344', receipt_show_phone: 'false' }).includes('09-4500223344')
    && !buildSampleText({ phone: '09-4500223344', receipt_template: 'compact' }).includes('09-4500223344'), 'sample');
}

/* ---------- kitchen model ---------- */
{
  const ticket = { header: { order_no: 'X-9', type: 'dine_in', table_name: 'VIP-1' }, items: [{ name: 'လက်ဖက်ရည်', qty: 3, note: 'ချို' }], settings: { receipt_printer_width: '80' } };
  const m = buildKitchenModel({ ticket, t: (x) => x });
  const row = findRow(m.blocks, 'လက်ဖက်ရည်');
  const note = m.blocks.find((b) => b.b === 'text' && String(b.text).includes('ချို'));
  check('kitchen row qty right-aligned', !!row && row.right === '× 3', JSON.stringify(row));
  check('kitchen note block present', !!note, 'note missing');
  check('kitchen honors settings paper 80', m.paper === '80', m.paper);
}

/* ---------- skipBlankRows (ESC J dot-feed optimization) ---------- */
{
  const W = 8; const H = 40;
  const bm = new Uint8Array(W * H);
  // Rows 0..1 black, rows 2..21 white (20 blank rows -> ESC J 20), rows 22..23 black, rows 24..39 trailing white (skipped)
  for (let x = 0; x < W; x += 1) {
    bm[0 * W + x] = 1;
    bm[1 * W + x] = 1;
    bm[22 * W + x] = 1;
    bm[23 * W + x] = 1;
  }
  const full = bitmapToEscpos(bm, W, H, { feedLines: 0, skipBlankRows: false });
  const opt = bitmapToEscpos(bm, W, H, { feedLines: 0, skipBlankRows: true });
  const hasEscJ20 = opt.some((b, i) => b === 0x1b && opt[i + 1] === 0x4a && opt[i + 2] === 20);
  check('skipBlankRows emits ESC J 20 for 20-row blank gap', hasEscJ20, hex(opt));
  check('skipBlankRows produces smaller output than full raster', opt.length < full.length, `${opt.length} < ${full.length}`);
}

console.log(`\n=== RECEIPT IMAGE: ${fail}/${pass + fail} failing ===`);
process.exit(fail ? 1 : 0);
