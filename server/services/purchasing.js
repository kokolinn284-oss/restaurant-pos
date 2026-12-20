import { db } from '../db.js';
import { roundQty, ymdLocal, HttpError, clampInt } from '../utils/helpers.js';
import { postStockMove } from './stock.js';

export const PO_STATUSES = ['draft', 'approved', 'ordered', 'partially_received', 'received', 'cancelled'];
const RECEIVABLE = new Set(['approved', 'ordered', 'partially_received']);

const int = (v) => Math.round(Number(v) || 0);
/* Never let a failed ROLLBACK hide the error that caused it. */
const rollback = () => { try { db.exec('ROLLBACK'); } catch {} };
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : 0);

function nextNo(table, column, prefix) {
  const short = ymdLocal().replace(/-/g, '').slice(2);
  const head = `${prefix}-${short}-`;
  const row = db.prepare(`SELECT COUNT(*) AS c FROM ${table} WHERE ${column} LIKE ?`).get(`${head}%`);
  return `${head}${String(row.c + 1).padStart(3, '0')}`;
}
export const nextPoNo = () => nextNo('purchase_orders', 'po_no', 'PO');
export const nextGrnNo = () => nextNo('goods_receipts', 'grn_no', 'GRN');

/* A discount bigger than the order is a slip of the finger, not a deal. Clamping it
   to a zero total would hide the mistake from the owner, so it is rejected instead. */
function poDiscount(discount, subtotal) {
  const disc = int(discount);
  if (disc < 0) throw new HttpError(400, 'လျှော့ငွေ အနုတ် မဖြစ်ရပါ');
  if (disc > subtotal) throw new HttpError(400, 'လျှော့ငွေသည် စုစုပေါင်းထက် မကျော်ရပါ');
  return disc;
}

/* A negative cost typed in the hurry of a delivery would quietly become a free
   line, so it is refused rather than rounded up to zero. */
function unitCostOf(raw) {
  const value = Number(raw);
  if (Number.isFinite(value) && value < 0) throw new HttpError(400, 'ကုန်ရင်း အနုတ် မဖြစ်ရပါ');
  return Math.max(0, int(raw));
}

export function getSupplier(id) {
  const s = db.prepare('SELECT * FROM suppliers WHERE id = ?').get(Number(id));
  if (!s) throw new HttpError(404, 'ကုန်သည်ကို မတွေ့ပါ');
  s.balance = supplierBalance(s.id);
  return s;
}

export function supplierBalance(id) {
  const row = db.prepare('SELECT COALESCE(SUM(amount), 0) AS v FROM supplier_ledger WHERE supplier_id = ?').get(Number(id));
  return int(row.v);
}

/* ---------- purchase orders ---------- */

function cleanPoItems(items) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'မှာယူမည့် ပစ္စည်း ထည့်ပါ');
  const seen = new Set();
  const out = [];
  for (const raw of items.slice(0, 500)) {
    const itemId = Number(raw?.item_id);
    const qty = roundQty(raw?.qty);
    if (seen.has(itemId)) continue;
    /* A line for an item that no longer exists must be refused, not forgotten —
       otherwise the order silently ships short of what was typed. */
    if (!Number.isInteger(itemId) || itemId <= 0) throw new HttpError(400, 'ပစ္စည်း မတွေ့ပါ');
    if (qty <= 0) throw new HttpError(400, 'အရေအတွက်သည် သုညထက် ကြီးရမည်');
    const item = db.prepare('SELECT id, name, unit, purchase_unit, convert_factor FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(itemId);
    if (!item) throw new HttpError(400, 'ပစ္စည်း မတွေ့ပါ');
    seen.add(itemId);
    const unitCost = unitCostOf(raw?.unit_cost);
    out.push({
      item_id: itemId,
      name: item.name,
      qty,
      unit: String(raw?.unit || item.purchase_unit || item.unit || ''),
      unit_cost: unitCost,
      convert_factor: num(item.convert_factor) || 1,
      note: String(raw?.note || '').slice(0, 200)
    });
  }
  if (!out.length) throw new HttpError(400, 'မှာယူမည့် ပစ္စည်း ထည့်ပါ');
  return out;
}

export function createPo({ supplier_id, items, note = '', expected_date = null, discount = 0, staffId = null }) {
  const supplier = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(Number(supplier_id));
  if (!supplier) throw new HttpError(400, 'ကုန်သည် ရွေးပါ');
  const lines = cleanPoItems(items);
  const subtotal = int(lines.reduce((s, l) => s + l.qty * l.unit_cost, 0));
  const disc = poDiscount(discount, subtotal);
  const total = subtotal - disc;
  const poNo = nextPoNo();

  db.exec('BEGIN');
  try {
    const head = db.prepare(`
      INSERT INTO purchase_orders (po_no, supplier_id, status, expected_date, subtotal, discount, total, note, created_by)
      VALUES (?, ?, 'draft', ?, ?, ?, ?, ?, ?)
    `).run(poNo, Number(supplier_id), expected_date || null, subtotal, disc, total, String(note || '').slice(0, 300), staffId ?? null);
    const poId = Number(head.lastInsertRowid);
    const ins = db.prepare('INSERT INTO po_items (po_id, item_id, qty, unit, unit_cost, note) VALUES (?, ?, ?, ?, ?, ?)');
    for (const l of lines) ins.run(poId, l.item_id, l.qty, l.unit, l.unit_cost, l.note);
    db.exec('COMMIT');
    return poDetail(poId);
  } catch (e) { rollback(); throw e; }
}

export function poDetail(id) {
  const po = db.prepare(`
    SELECT p.*, s.name AS supplier_name, s.phone AS supplier_phone
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id WHERE p.id = ?
  `).get(Number(id));
  if (!po) throw new HttpError(404, 'မှာယူမှု မတွေ့ပါ');
  po.items = db.prepare(`
    SELECT pi.*, i.name, i.unit AS stock_unit, i.convert_factor, i.qty AS stock_qty,
           ROUND(pi.qty - pi.received_qty, 3) AS remaining_qty
    FROM po_items pi JOIN inventory_items i ON i.id = pi.item_id
    WHERE pi.po_id = ? ORDER BY pi.id
  `).all(po.id);
  po.receipts = db.prepare('SELECT id, grn_no, received_at, invoice_total, status FROM goods_receipts WHERE po_id = ? ORDER BY id').all(po.id);
  return po;
}

export function updatePo(id, { items, note, expected_date, discount } = {}, { draftOnly = true } = {}) {
  const po = poDetail(id);
  if (draftOnly && po.status !== 'draft') throw new HttpError(409, 'အတည်ပြုပြီးသော မှာယူမှုကို မပြင်နိုင်ပါ');
  db.exec('BEGIN');
  try {
    if (items !== undefined) {
      const lines = cleanPoItems(items);
      db.prepare('DELETE FROM po_items WHERE po_id = ?').run(po.id);
      const ins = db.prepare('INSERT INTO po_items (po_id, item_id, qty, unit, unit_cost, note) VALUES (?, ?, ?, ?, ?, ?)');
      for (const l of lines) ins.run(po.id, l.item_id, l.qty, l.unit, l.unit_cost, l.note);
      const subtotal = int(lines.reduce((s, l) => s + l.qty * l.unit_cost, 0));
      /* A discount kept from before can outgrow a shrunken order — say so instead
         of writing a total of zero. */
      const disc = poDiscount(discount === undefined ? po.discount : discount, subtotal);
      db.prepare('UPDATE purchase_orders SET subtotal = ?, discount = ?, total = ? WHERE id = ?')
        .run(subtotal, disc, subtotal - disc, po.id);
    } else if (discount !== undefined) {
      const disc = poDiscount(discount, int(po.subtotal));
      db.prepare('UPDATE purchase_orders SET discount = ?, total = ? WHERE id = ?')
        .run(disc, int(po.subtotal) - disc, po.id);
    }
    if (note !== undefined) db.prepare('UPDATE purchase_orders SET note = ? WHERE id = ?').run(String(note).slice(0, 300), po.id);
    if (expected_date !== undefined) db.prepare('UPDATE purchase_orders SET expected_date = ? WHERE id = ?').run(expected_date || null, po.id);
    db.prepare("UPDATE purchase_orders SET updated_at = datetime('now','localtime') WHERE id = ?").run(po.id);
    db.exec('COMMIT');
  } catch (e) { rollback(); throw e; }
  return poDetail(po.id);
}

export function setPoStatus(id, status, staffId = null, reason = '') {
  const po = poDetail(id);
  if (status === 'approved') {
    if (po.status !== 'draft') throw new HttpError(409, 'မူကြမ်း မှာယူမှုကိုသာ အတည်ပြုနိုင်သည်');
    if (!po.items.length) throw new HttpError(400, 'ပစ္စည်း မပါဘဲ အတည်ပြုလို့ မရပါ');
    db.prepare("UPDATE purchase_orders SET status = 'approved', approved_by = ?, approved_at = datetime('now','localtime') WHERE id = ?")
      .run(staffId ?? null, po.id);
  } else if (status === 'ordered') {
    if (po.status !== 'approved') throw new HttpError(409, 'အတည်ပြုပြီးမှ မှာယူနိုင်သည်');
    db.prepare("UPDATE purchase_orders SET status = 'ordered' WHERE id = ?").run(po.id);
  } else if (status === 'cancelled') {
    if (['received', 'cancelled'].includes(po.status)) throw new HttpError(409, 'ဒီမှာယူမှုကို ပယ်ဖျက်လို့ မရပါ');
    db.prepare("UPDATE purchase_orders SET status = 'cancelled', cancelled_reason = ? WHERE id = ?")
      .run(String(reason || '').slice(0, 200), po.id);
  } else {
    throw new HttpError(400, 'မမှန်ကန်သော အခြေအနေ');
  }
  return poDetail(po.id);
}

export function listPos({ status, supplier_id, q = '', limit = 100, offset = 0 } = {}) {
  const where = ['1 = 1'];
  const args = [];
  if (status && PO_STATUSES.includes(status)) { where.push('p.status = ?'); args.push(status); }
  if (supplier_id) { where.push('p.supplier_id = ?'); args.push(Number(supplier_id)); }
  if (q) { where.push('(p.po_no LIKE ? OR s.name LIKE ?)'); args.push(`%${q}%`, `%${q}%`); }
  const clause = where.join(' AND ');
  const total = db.prepare(`
    SELECT COUNT(*) AS c FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id WHERE ${clause}
  `).get(...args).c;
  const rows = db.prepare(`
    SELECT p.*, s.name AS supplier_name,
      (SELECT COUNT(*) FROM po_items i WHERE i.po_id = p.id) AS line_count,
      (SELECT COALESCE(SUM(i.qty), 0) FROM po_items i WHERE i.po_id = p.id) AS qty_total,
      (SELECT COALESCE(SUM(i.received_qty), 0) FROM po_items i WHERE i.po_id = p.id) AS qty_received
    FROM purchase_orders p JOIN suppliers s ON s.id = p.supplier_id
    WHERE ${clause} ORDER BY p.id DESC LIMIT ? OFFSET ?
  `).all(...args, clampInt(limit, 1, 500, 100), Math.max(0, Number(offset) || 0));
  return { rows, total };
}

/* ---------- goods receipt ---------- */

/* Units: a PO/GRN line is counted in the purchase unit (ပြည်), stock is kept
   in the usage unit (ကီလို), so every receipt converts once, here. */
function applyCosting(itemId, usageQty, lineTotal) {
  const it = db.prepare('SELECT qty, avg_cost FROM inventory_items WHERE id = ?').get(itemId);
  const prevQty = Math.max(0, num(it?.qty));
  const prevAvg = num(it?.avg_cost);
  const newQty = prevQty + usageQty;
  const newAvg = newQty > 0
    ? roundQty((prevQty * prevAvg + lineTotal) / newQty)
    : roundQty(lineTotal / Math.max(usageQty, 0.001));
  const unitCost = Math.round(lineTotal / Math.max(usageQty, 0.001));
  db.prepare('UPDATE inventory_items SET avg_cost = ?, last_cost = ?, cost = ? WHERE id = ?')
    .run(newAvg, unitCost, unitCost, itemId);
  return { avg_cost: newAvg, unit_cost: unitCost };
}

export function postGrn({
  po_id = null, supplier_id = null, items, invoice_no = '', invoice_total = null,
  paid_amount = 0, received_on = null, note = '', clientRef = null, staffId = null,
  discount = 0, payment_method = 'cash'
}) {
  if (clientRef) {
    const dup = db.prepare('SELECT id, grn_no FROM goods_receipts WHERE client_ref = ?').get(String(clientRef));
    if (dup) return { ...grnDetail(dup.id), duplicated: true };
  }
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'လက်ခံမည့် ပစ္စည်း ထည့်ပါ');

  let po = null;
  if (po_id) {
    po = poDetail(po_id);
    if (!RECEIVABLE.has(po.status)) throw new HttpError(409, 'ဒီမှာယူမှုကို လက်ခံလို့ မရတော့ပါ');
    supplier_id = po.supplier_id;
  }
  const supplier = db.prepare('SELECT id, name FROM suppliers WHERE id = ?').get(Number(supplier_id));
  if (!supplier) throw new HttpError(400, 'ကုန်သည် ရွေးပါ');

  const poLines = po ? new Map(po.items.map((l) => [l.id, l])) : new Map();
  const lines = [];
  for (const raw of items.slice(0, 500)) {
    const qty = roundQty(raw?.qty);
    /* A minus sign among otherwise good lines must not drop that line in silence. */
    if (qty < 0) throw new HttpError(400, 'အရေအတွက် အနုတ် မဖြစ်ရပါ');
    if (qty <= 0) continue;
    let itemId = Number(raw?.item_id);
    let unitCost = unitCostOf(raw?.unit_cost);
    let unit = String(raw?.unit || '');
    let factor = 1;
    let poItemId = null;
    if (po) {
      const poLine = poLines.get(Number(raw?.po_item_id));
      if (!poLine) continue;
      poItemId = poLine.id;
      itemId = poLine.item_id;
      unit = poLine.unit;
      unitCost = raw?.unit_cost === undefined ? poLine.unit_cost : unitCost;
      factor = num(poLine.convert_factor) || 1;
    } else {
      if (!Number.isInteger(itemId) || itemId <= 0) throw new HttpError(400, 'ပစ္စည်း မတွေ့ပါ');
      const item = db.prepare('SELECT id, unit, purchase_unit, convert_factor FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(itemId);
      if (!item) throw new HttpError(400, 'ပစ္စည်း မတွေ့ပါ');
      unit = unit || item.purchase_unit || item.unit;
      factor = num(item.convert_factor) || 1;
    }
    const usageQty = roundQty(qty * factor);
    lines.push({
      item_id: itemId, po_item_id: poItemId, qty, unit, unit_cost: unitCost,
      usage_qty: usageQty, line_total: int(qty * unitCost),
      expiry_date: raw?.expiry_date || null, note: String(raw?.note || '').slice(0, 200)
    });
  }
  if (!lines.length) throw new HttpError(400, 'လက်ခံမည့် ပစ္စည်း ထည့်ပါ');

  const billed = lines.reduce((s, l) => s + l.line_total, 0);
  const disc = Math.max(0, int(discount));
  if (disc > billed) throw new HttpError(400, 'လျှော့ငွေသည် စုစုပေါင်းထက် မကျော်ရပါ');
  const total = invoice_total === null || invoice_total === undefined ? billed - disc : int(invoice_total);
  const paid = Math.max(0, int(paid_amount));
  const method = ['cash', 'kpay', 'wave', 'credit'].includes(String(payment_method)) ? String(payment_method) : 'cash';
  const receivedAt = /^\d{4}-\d{2}-\d{2}$/.test(String(received_on || '')) ? String(received_on) : null;

  /* The header discount is shared pro-rata across the lines so the moving
     average reflects what the goods actually cost after the discount. */
  let remaining = disc;
  lines.forEach((l, idx) => {
    const share = idx === lines.length - 1
      ? remaining
      : Math.min(remaining, billed > 0 ? Math.round((l.line_total * disc) / billed) : 0);
    remaining -= share;
    l.eff_total = l.line_total - share;
  });

  const grnNo = nextGrnNo();
  let grnId;

  db.exec('BEGIN');
  try {
    const head = db.prepare(`
      INSERT INTO goods_receipts (grn_no, po_id, supplier_id, received_at, invoice_no, invoice_total, discount, paid_amount, status, client_ref, note, created_by)
      VALUES (?, ?, ?, COALESCE(?, datetime('now','localtime')), ?, ?, ?, ?, 'posted', ?, ?, ?)
    `).run(grnNo, po ? po.id : null, supplier.id, receivedAt, String(invoice_no || '').slice(0, 60), total, disc, paid,
      clientRef ? String(clientRef).slice(0, 80) : null, String(note || '').slice(0, 300), staffId ?? null);
    grnId = Number(head.lastInsertRowid);

    const insItem = db.prepare(`
      INSERT INTO grn_items (grn_id, po_item_id, item_id, qty, unit, unit_cost, expiry_date, note)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const l of lines) {
      insItem.run(grnId, l.po_item_id, l.item_id, l.qty, l.unit, l.unit_cost, l.expiry_date, l.note);
      const unitCostForStock = Math.round(l.eff_total / Math.max(l.usage_qty, 0.001));
      postStockMove({
        itemId: l.item_id,
        qty: l.usage_qty,
        type: 'purchase',
        note: `${grnNo}${invoice_no ? ` · ${invoice_no}` : ''}`,
        refType: 'grn',
        refId: grnId,
        unitCost: unitCostForStock,
        staffId
      });
      applyCosting(l.item_id, l.usage_qty, l.eff_total);
      if (l.po_item_id) {
        db.prepare('UPDATE po_items SET received_qty = ROUND(received_qty + ?, 3) WHERE id = ?').run(l.qty, l.po_item_id);
      }
    }

    db.prepare(`
      INSERT INTO supplier_ledger (supplier_id, entry_type, ref_type, ref_id, amount, note, created_by)
      VALUES (?, 'invoice', 'grn', ?, ?, ?, ?)
    `).run(supplier.id, grnId, total, `${grnNo} ကုန်ပစ္စည်း လက်ခံခ`, staffId ?? null);
    if (paid > 0) {
      db.prepare(`
        INSERT INTO supplier_ledger (supplier_id, entry_type, ref_type, ref_id, amount, method, note, created_by)
        VALUES (?, 'payment', 'grn', ?, ?, ?, ?, ?)
      `).run(supplier.id, grnId, -paid, method, `${grnNo} အပေါ် ချက်ချင်း ပေးချေ`, staffId ?? null);
    }

    if (po) {
      const rows = db.prepare('SELECT qty, received_qty FROM po_items WHERE po_id = ?').all(po.id);
      const done = rows.every((r) => num(r.received_qty) >= num(r.qty) - 0.0005);
      db.prepare("UPDATE purchase_orders SET status = ?, updated_at = datetime('now','localtime') WHERE id = ?")
        .run(done ? 'received' : 'partially_received', po.id);
    }
    db.exec('COMMIT');
  } catch (e) {
    rollback();
    throw e;
  }

  return { ...grnDetail(grnId), duplicated: false };
}

export function grnDetail(id) {
  const grn = db.prepare(`
    SELECT g.*, s.name AS supplier_name, p.po_no
    FROM goods_receipts g JOIN suppliers s ON s.id = g.supplier_id
    LEFT JOIN purchase_orders p ON p.id = g.po_id WHERE g.id = ?
  `).get(Number(id));
  if (!grn) throw new HttpError(404, 'လက်ခံမှု မတွေ့ပါ');
  grn.items = db.prepare(`
    SELECT gi.*, i.name FROM grn_items gi JOIN inventory_items i ON i.id = gi.item_id
    WHERE gi.grn_id = ? ORDER BY gi.id
  `).all(grn.id);
  return grn;
}

export function listGrns({ supplier_id, po_id, q = '', limit = 100, offset = 0 } = {}) {
  const where = ['1 = 1'];
  const args = [];
  if (supplier_id) { where.push('g.supplier_id = ?'); args.push(Number(supplier_id)); }
  if (po_id) { where.push('g.po_id = ?'); args.push(Number(po_id)); }
  const needle = String(q || '').trim();
  if (needle) {
    where.push('(g.grn_no LIKE ? OR s.name LIKE ? OR g.invoice_no LIKE ? OR p.po_no LIKE ?)');
    args.push(`%${needle}%`, `%${needle}%`, `%${needle}%`, `%${needle}%`);
  }
  const clause = where.join(' AND ');
  // the count must see every join the page searches, or a po_no hit is missing from X-Total-Count
  const tables = `FROM goods_receipts g JOIN suppliers s ON s.id = g.supplier_id
    LEFT JOIN purchase_orders p ON p.id = g.po_id`;
  const total = db.prepare(`SELECT COUNT(*) AS c ${tables} WHERE ${clause}`).get(...args).c;
  const rows = db.prepare(`
    SELECT g.*, s.name AS supplier_name, p.po_no,
      (SELECT COUNT(*) FROM grn_items i WHERE i.grn_id = g.id) AS line_count
    ${tables}
    WHERE ${clause} ORDER BY g.id DESC LIMIT ? OFFSET ?
  `).all(...args, clampInt(limit, 1, 500, 100), Math.max(0, Number(offset) || 0));
  return { rows, total };
}

/* ---------- supplier ledger ---------- */

export function paySupplier({ supplier_id, amount, method = 'cash', note = '', staffId = null }) {
  const supplier = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(Number(supplier_id));
  if (!supplier) throw new HttpError(400, 'ကုန်သည် ရွေးပါ');
  const value = int(amount);
  if (value <= 0) throw new HttpError(400, 'ပေးချေမည့် ငွေ ထည့်ပါ');
  const r = db.prepare(`
    INSERT INTO supplier_ledger (supplier_id, entry_type, ref_type, amount, method, note, created_by)
    VALUES (?, 'payment', 'manual', ?, ?, ?, ?)
  `).run(supplier.id, -value, String(method || 'cash'), String(note || '').slice(0, 200), staffId ?? null);
  return { id: Number(r.lastInsertRowid), balance: supplierBalance(supplier.id) };
}

export function supplierLedger({ supplier_id, limit = 100, offset = 0 } = {}) {
  const where = ['1 = 1'];
  const args = [];
  if (supplier_id) { where.push('l.supplier_id = ?'); args.push(Number(supplier_id)); }
  const clause = where.join(' AND ');
  const total = db.prepare(`
    SELECT COUNT(*) AS c FROM supplier_ledger l JOIN suppliers s ON s.id = l.supplier_id WHERE ${clause}
  `).get(...args).c;
  const rows = db.prepare(`
    SELECT l.*, s.name AS supplier_name FROM supplier_ledger l
    JOIN suppliers s ON s.id = l.supplier_id
    WHERE ${clause} ORDER BY l.id DESC LIMIT ? OFFSET ?
  `).all(...args, clampInt(limit, 1, 500, 100), Math.max(0, Number(offset) || 0));
  return { rows, total };
}
