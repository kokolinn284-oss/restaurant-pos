import { Router } from 'express';
import { db } from '../db.js';
import { pageParams, sendPaged } from '../utils/helpers.js';
import { broadcast } from '../services/sse.js';
import {
  createPo, updatePo, setPoStatus, listPos, poDetail,
  postGrn, listGrns, grnDetail,
  paySupplier, supplierLedger, supplierBalance, getSupplier
} from '../services/purchasing.js';

export const purchasingRouter = Router();

const fail = (res, e) => res.status(e.status || 500).json({ error: e.message || 'မအောင်မြင်ပါ' });
const only = (...roles) => (req, res, next) =>
  roles.includes(req.staff?.role) ? next() : res.status(403).json({ error: 'ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ' });
const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
const int = (v) => Math.round(Number(v) || 0);

/* ---------- suppliers ---------- */

purchasingRouter.get('/api/suppliers', (req, res) => {
  const q = str(req.query.q, 60);
  const includeInactive = String(req.query.all || '') === '1';
  const where = [];
  const args = [];
  if (!includeInactive) where.push('s.active = 1');
  if (q) { where.push('(s.name LIKE ? OR s.phone LIKE ? OR s.contact_person LIKE ?)'); args.push(`%${q}%`, `%${q}%`, `%${q}%`); }
  const rows = db.prepare(`
    SELECT s.*,
      COALESCE((SELECT SUM(l.amount) FROM supplier_ledger l WHERE l.supplier_id = s.id), 0) AS balance,
      (SELECT COUNT(*) FROM purchase_orders p WHERE p.supplier_id = s.id) AS po_count,
      (SELECT MAX(g.received_at) FROM goods_receipts g WHERE g.supplier_id = s.id) AS last_receipt
    FROM suppliers s
    ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY s.active DESC, s.name COLLATE NOCASE
  `).all(...args);
  res.json({ suppliers: rows, total: rows.length });
});

purchasingRouter.get('/api/suppliers/:id', (req, res) => {
  try {
    const supplier = getSupplier(req.params.id);
    supplier.ledger = supplierLedger({ supplier_id: supplier.id, limit: 30 }).rows;
    supplier.receipts = listGrns({ supplier_id: supplier.id, limit: 10 }).rows;
    supplier.orders = listPos({ supplier_id: supplier.id, limit: 10 }).rows;
    res.json(supplier);
  } catch (e) { fail(res, e); }
});

purchasingRouter.post('/api/suppliers', only('owner', 'cashier'), (req, res) => {
  const name = str(req.body?.name);
  if (!name) return res.status(400).json({ error: 'ကုန်သည် အမည် ထည့်ပါ' });
  const r = db.prepare(`
    INSERT INTO suppliers (name, contact_person, phone, address, payment_terms, note)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(name, str(req.body?.contact_person), str(req.body?.phone, 40), str(req.body?.address, 300),
    str(req.body?.payment_terms, 40), str(req.body?.note, 300));
  res.json({ ok: true, id: Number(r.lastInsertRowid) });
});

purchasingRouter.patch('/api/suppliers/:id', only('owner', 'cashier'), (req, res) => {
  const id = Number(req.params.id);
  const supplier = db.prepare('SELECT id FROM suppliers WHERE id = ?').get(id);
  if (!supplier) return res.status(404).json({ error: 'ကုန်သည်ကို မတွေ့ပါ' });
  const fields = {
    name: (v) => str(v),
    contact_person: (v) => str(v),
    phone: (v) => str(v, 40),
    address: (v) => str(v, 300),
    payment_terms: (v) => str(v, 40),
    note: (v) => str(v, 300),
    active: (v) => (v ? 1 : 0)
  };
  const sets = [];
  const args = [];
  for (const [key, clean] of Object.entries(fields)) {
    if (req.body?.[key] === undefined) continue;
    sets.push(`${key} = ?`);
    args.push(clean(req.body[key]));
  }
  if (!sets.length) return res.json({ ok: true });
  db.prepare(`UPDATE suppliers SET ${sets.join(', ')} WHERE id = ?`).run(...args, id);
  res.json({ ok: true });
});

/* Never deletes: an inactive supplier keeps every PO and ledger row readable. */
purchasingRouter.delete('/api/suppliers/:id', only('owner'), (req, res) => {
  const r = db.prepare('UPDATE suppliers SET active = 0 WHERE id = ?').run(Number(req.params.id));
  if (!r.changes) return res.status(404).json({ error: 'ကုန်သည်ကို မတွေ့ပါ' });
  res.json({ ok: true });
});

/* ---------- purchase orders ---------- */

purchasingRouter.get('/api/purchase-orders', (req, res) => {
  const { limit, offset } = pageParams(req, { limit: 100, max: 500 });
  const { rows, total } = listPos({
    status: req.query.status, supplier_id: req.query.supplier_id, q: str(req.query.q, 60), limit, offset
  });
  sendPaged(res, { orders: rows }, total);
});

purchasingRouter.get('/api/purchase-orders/:id', (req, res) => {
  try { res.json(poDetail(req.params.id)); } catch (e) { fail(res, e); }
});

purchasingRouter.post('/api/purchase-orders', only('owner', 'cashier'), (req, res) => {
  try {
    const po = createPo({
      supplier_id: req.body?.supplier_id,
      items: req.body?.items,
      note: req.body?.note,
      expected_date: req.body?.expected_date || null,
      discount: int(req.body?.discount),
      staffId: req.staff?.id
    });
    res.json({ ok: true, ...po });
  } catch (e) { fail(res, e); }
});

purchasingRouter.patch('/api/purchase-orders/:id', only('owner', 'cashier'), (req, res) => {
  try {
    res.json({ ok: true, ...updatePo(req.params.id, {
      items: req.body?.items,
      note: req.body?.note,
      expected_date: req.body?.expected_date,
      discount: req.body?.discount
    }) });
  } catch (e) { fail(res, e); }
});

purchasingRouter.post('/api/purchase-orders/:id/approve', only('owner'), (req, res) => {
  try { res.json({ ok: true, ...setPoStatus(req.params.id, 'approved', req.staff?.id) }); } catch (e) { fail(res, e); }
});

purchasingRouter.post('/api/purchase-orders/:id/order', only('owner', 'cashier'), (req, res) => {
  try { res.json({ ok: true, ...setPoStatus(req.params.id, 'ordered') }); } catch (e) { fail(res, e); }
});

purchasingRouter.post('/api/purchase-orders/:id/cancel', only('owner'), (req, res) => {
  try {
    res.json({ ok: true, ...setPoStatus(req.params.id, 'cancelled', req.staff?.id, req.body?.reason) });
  } catch (e) { fail(res, e); }
});

/* ---------- goods receipts ---------- */

purchasingRouter.get('/api/goods-receipts', (req, res) => {
  const { limit, offset } = pageParams(req, { limit: 100, max: 500 });
  const { rows, total } = listGrns({
    supplier_id: req.query.supplier_id, po_id: req.query.po_id, q: str(req.query.q, 60), limit, offset
  });
  sendPaged(res, { receipts: rows }, total);
});

purchasingRouter.get('/api/goods-receipts/:id', (req, res) => {
  try { res.json(grnDetail(req.params.id)); } catch (e) { fail(res, e); }
});

purchasingRouter.post('/api/goods-receipts', only('owner', 'cashier'), (req, res) => {
  try {
    const grn = postGrn({
      po_id: req.body?.po_id || null,
      supplier_id: req.body?.supplier_id || null,
      items: req.body?.items,
      invoice_no: req.body?.invoice_no,
      invoice_total: req.body?.invoice_total ?? null,
      paid_amount: int(req.body?.paid_amount),
      discount: int(req.body?.discount),
      payment_method: req.body?.payment_method || 'cash',
      received_on: req.body?.received_on || null,
      note: req.body?.note,
      clientRef: req.body?.client_ref || null,
      staffId: req.staff?.id
    });
    broadcast('inventory');
    res.json({ ok: true, ...grn });
  } catch (e) { fail(res, e); }
});

/* ---------- supplier ledger ---------- */

purchasingRouter.get('/api/supplier-ledger', (req, res) => {
  const { limit, offset } = pageParams(req, { limit: 100, max: 500 });
  const { rows, total } = supplierLedger({ supplier_id: req.query.supplier_id, limit, offset });
  sendPaged(res, {
    entries: rows,
    balance: req.query.supplier_id ? supplierBalance(req.query.supplier_id) : null
  }, total);
});

purchasingRouter.post('/api/suppliers/:id/payments', only('owner', 'cashier'), (req, res) => {
  try {
    res.json({ ok: true, ...paySupplier({
      supplier_id: req.params.id,
      amount: int(req.body?.amount),
      method: req.body?.method,
      note: req.body?.note,
      staffId: req.staff?.id
    }) });
  } catch (e) { fail(res, e); }
});
