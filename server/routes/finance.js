import { Router } from 'express';
import { db, getSettings } from '../db.js';
import { ymdLocal, normalizeTs, pageParams, sendPaged } from '../utils/helpers.js';
import { broadcast } from '../services/sse.js';
import { logAudit } from '../services/audit-trail.js';
import { RQ } from '../services/audit-reasons.js';

export const financeRouter = Router();

financeRouter.get('/api/credits', (req, res) => {
  const { limit, offset } = pageParams(req, { limit: 200, max: 500 });
  const all = req.query.all === '1';
  const q = String(req.query.q || '').trim();
  const where = ['1 = 1'];
  const args = [];
  if (!all) where.push('c.settled_at IS NULL');
  if (q) {
    where.push('(cu.name LIKE ? OR cu.phone LIKE ? OR c.note LIKE ? OR o.order_no LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const clause = where.join(' AND ');
  const tables = `FROM credits c JOIN customers cu ON cu.id = c.customer_id LEFT JOIN orders o ON o.id = c.order_id`;
  const total = db.prepare(`SELECT COUNT(*) AS c ${tables} WHERE ${clause}`).get(...args).c;
  // the unpaid KPI has to survive paging, so the sum comes from SQL, not from the page
  const outstanding = db.prepare('SELECT COALESCE(SUM(amount - paid), 0) AS amount FROM credits WHERE settled_at IS NULL').get().amount;
  const rows = db.prepare(`
    SELECT c.*, cu.name AS customer_name, cu.phone, o.order_no
    ${tables}
    WHERE ${clause}
    ORDER BY c.id DESC LIMIT ? OFFSET ?
  `).all(...args, limit, offset);
  sendPaged(res, rows, total, { 'X-Total-Outstanding': outstanding });
});

financeRouter.post('/api/credits/:id/pay', (req, res) => {
  const id = Number(req.params.id);
  const body = req.body || {};
  const cur = db.prepare('SELECT * FROM credits WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'မတွေ့ပါ' });
  if (cur.settled_at) return res.status(400).json({ error: 'အကြွေး ရှင်းပြီးသားပါ' });
  const remaining = cur.amount - cur.paid;
  const amount = Math.min(remaining, Math.max(0, Math.round(Number(body.amount) || 0)));
  if (amount <= 0) return res.status(400).json({ error: 'ဖြတ်မည့်ငွေ ထည့်ပါ' });
  const method = String(body.method || 'cash');
  const paid = cur.paid + amount;
  db.exec('BEGIN');
  try {
    db.prepare(`UPDATE credits SET paid = ?, settled_at = ${paid >= cur.amount ? "datetime('now','localtime')" : 'NULL'} WHERE id = ?`).run(paid, id);
    db.prepare('INSERT INTO credit_payments (credit_id, amount, method, staff_id) VALUES (?, ?, ?, ?)')
      .run(id, amount, method, req.staff?.id ?? null);
    /* Money came in with no bill in front of it — the person who accepted the
       repayment method and amount belongs in the audit trail, like the undo path. */
    const debtor = db.prepare('SELECT name FROM customers WHERE id = ?').get(cur.customer_id);
    const fromOrder = cur.order_id ? db.prepare('SELECT order_no FROM orders WHERE id = ?').get(cur.order_id) : null;
    logAudit({
      action: 'credit_pay',
      orderId: cur.order_id ?? null,
      orderNo: fromOrder?.order_no || '',
      itemName: debtor?.name || '',
      amount,
      reason: `အကြွေး ပြန်ရှင်း (${method})`,
      reasonKey: RQ.CREDIT_REPAID, reasonArgs: { method },
      staff: req.staff
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'အကြွေး ဖြတ်ခြင်း မအောင်မြင်ပါ' });
  }
  broadcast('credits');
  broadcast('shifts');
  res.json({ ok: true, paid, settled: paid >= cur.amount });
});

/* Each lump a customer paid on a debt, newest first. */
financeRouter.get('/api/credits/:id/payments', (req, res) => {
  const id = Number(req.params.id);
  if (!db.prepare('SELECT 1 FROM credits WHERE id = ?').get(id)) return res.status(404).json({ error: 'မတွေ့ပါ' });
  res.json(db.prepare(`
    SELECT cp.*, COALESCE(m.name, cp.method) AS method_name, s.name AS staff_name
    FROM credit_payments cp
    LEFT JOIN payment_methods m ON m.code = cp.method
    LEFT JOIN staff s ON s.id = cp.staff_id
    WHERE cp.credit_id = ? ORDER BY cp.paid_at DESC, cp.id DESC
  `).all(id));
});

/* A repayment typed into the wrong bill, or cash the shop never really received, has to be
   undoable. Reversing puts the debt back and takes the money out of that day's drawer, so
   the reason is written to the audit log and only the owner may do it. */
financeRouter.delete('/api/credit-payments/:id', (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ဆိုင်ရှင်သာ ပြန်ညှိနိုင်ပါသည်' });
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM credit_payments WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: 'ဆပ်မှု မှတ်တမ်း မတွေ့ပါ' });
  const credit = db.prepare('SELECT * FROM credits WHERE id = ?').get(row.credit_id);
  if (!credit) return res.status(404).json({ error: 'အကြွေး မတွေ့ပါ' });
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'ပြန်ညှိရသည့် အကြောင်းပြချက် ထည့်ပါ' });

  const paid = Math.max(0, Number(credit.paid || 0) - Number(row.amount || 0));
  const settled = paid >= Number(credit.amount || 0);
  db.exec('BEGIN');
  try {
    db.prepare('DELETE FROM credit_payments WHERE id = ?').run(id);
    db.prepare(`UPDATE credits SET paid = ?,
        settled_at = CASE WHEN ? >= amount THEN COALESCE(settled_at, datetime('now','localtime')) ELSE NULL END
      WHERE id = ?`).run(paid, paid, credit.id);
    const order = credit.order_id ? db.prepare('SELECT order_no FROM orders WHERE id = ?').get(credit.order_id) : null;
    const customer = db.prepare('SELECT name FROM customers WHERE id = ?').get(credit.customer_id);
    logAudit({
      action: 'credit_unpay',
      orderId: credit.order_id ?? null,
      orderNo: order?.order_no || '',
      itemName: customer?.name || '',
      amount: row.amount,
      reason: `${reason} (ဆပ်ခဲ့သည့် ${String(row.paid_at || '').slice(0, 16).replace('T', ' ')})`,
      staff: req.staff
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'ပြန်ညှိခြင်း မအောင်မြင်ပါ' });
  }
  broadcast('credits');
  broadcast('shifts');
  res.json({ ok: true, paid, settled });
});


financeRouter.get('/api/expense-categories', (req, res) => {
  res.json(db.prepare(`
    SELECT c.id, c.name, COUNT(e.id) AS count, COALESCE(SUM(e.amount), 0) AS amount
    FROM expense_categories c LEFT JOIN expenses e ON e.category = c.name
    GROUP BY c.id ORDER BY c.id
  `).all());
});

financeRouter.post('/api/expense-categories', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'အမျိုးအစား အမည် ထည့်ပါ' });
  if (name.length > 40) return res.status(400).json({ error: 'အမည် ရှည်လွန်းနေပါသည်' });
  try {
    const r = db.prepare('INSERT INTO expense_categories (name) VALUES (?)').run(name);
    broadcast('expenses');
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  } catch {
    res.status(409).json({ error: 'အမျိုးအစား ရှိပြီးသားပါ' });
  }
});

financeRouter.patch('/api/expense-categories/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'အမျိုးအစား မတွေ့ပါ' });
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'အမျိုးအစား အမည် ထည့်ပါ' });
  if (name.length > 40) return res.status(400).json({ error: 'အမည် ရှည်လွန်းနေပါသည်' });
  try {
    db.exec('BEGIN');
    db.prepare('UPDATE expense_categories SET name = ? WHERE id = ?').run(name, cur.id);
    db.prepare('UPDATE expenses SET category = ? WHERE category = ?').run(name, cur.name);
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return res.status(409).json({ error: 'အမျိုးအစား ရှိပြီးသားပါ' });
  }
  broadcast('expenses');
  res.json({ ok: true });
});

financeRouter.delete('/api/expense-categories/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM expense_categories WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'အမျိုးအစား မတွေ့ပါ' });
  const used = db.prepare('SELECT COUNT(*) AS c FROM expenses WHERE category = ?').get(cur.name).c;
  if (used) return res.status(409).json({ error: `ဤအမျိုးအစားကို မှတ်တမ်း ${used} ခု အသုံးပြုနေပါသည် — ဖျက်မရပါ` });
  db.prepare('DELETE FROM expense_categories WHERE id = ?').run(cur.id);
  broadcast('expenses');
  res.json({ ok: true });
});

financeRouter.get('/api/expenses', (req, res) => {
  const { limit, offset } = pageParams(req, { limit: 200, max: 1000 });
  const from = req.query.from || ymdLocal();
  const to = req.query.to || from;
  const q = String(req.query.q || '').trim();
  const category = String(req.query.category || '').trim();
  const day = "COALESCE(NULLIF(e.spent_on, ''), date(e.created_at))";
  const where = [`${day} BETWEEN ? AND ?`];
  const args = [from, to];
  if (category) { where.push('e.category = ?'); args.push(category); }
  if (q) {
    where.push('(e.note LIKE ? OR e.vendor LIKE ? OR e.category LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`);
  }
  const clause = where.join(' AND ');
  // totals describe the whole filtered range, never just the page on screen
  const agg = db.prepare(`
    SELECT COUNT(*) AS count, COALESCE(SUM(e.amount), 0) AS total,
           COALESCE(SUM(CASE WHEN e.method = 'cash' THEN e.amount ELSE 0 END), 0) AS cash,
           COALESCE(SUM(CASE WHEN e.method = 'cash' THEN 0 ELSE e.amount END), 0) AS bank
    FROM expenses e WHERE ${clause}
  `).get(...args);
  const byCategory = db.prepare(`
    SELECT COALESCE(e.category, '') AS category, COALESCE(SUM(e.amount), 0) AS amount
    FROM expenses e WHERE ${clause} GROUP BY COALESCE(e.category, '') ORDER BY amount DESC
  `).all(...args);
  const rows = db.prepare(`
    SELECT e.id, e.category, e.amount, e.note, e.created_at, e.staff_id, e.vendor, e.method,
           ${day} AS spent_on, s.name AS staff_name
    FROM expenses e LEFT JOIN staff s ON s.id = e.staff_id
    WHERE ${clause} ORDER BY spent_on DESC, e.id DESC LIMIT ? OFFSET ?
  `).all(...args, limit, offset);
  res.setHeader('X-Total-Count', String(agg.count));
  res.json({
    rows,
    count: agg.count,
    total: agg.total,
    cash: agg.cash,
    bank: agg.bank,
    byCategory
  });
});

financeRouter.post('/api/expenses', (req, res) => {
  const { category = '', amount, note = '', spent_on, method = 'cash', vendor = '' } = req.body || {};
  const amt = Math.round(Number(amount) || 0);
  if (amt <= 0) return res.status(400).json({ error: 'ပမာဏ ထည့်ပါ' });
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(spent_on || '')) ? spent_on : ymdLocal();
  const cat = String(category).trim();
  if (cat) db.prepare('INSERT OR IGNORE INTO expense_categories (name) VALUES (?)').run(cat);
  db.prepare(`INSERT INTO expenses (category, amount, note, spent_on, method, vendor, staff_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(cat, amt, String(note).trim(), day, method === 'bank' ? 'bank' : 'cash', String(vendor).trim(), req.staff.id);
  broadcast('expenses');
  res.json({ ok: true });
});

financeRouter.patch('/api/expenses/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM expenses WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'အသုံးစရိတ် မတွေ့ပါ' });
  const { category = '', amount, note = '', spent_on, method = 'cash', vendor = '' } = req.body || {};
  const amt = Math.round(Number(amount) || 0);
  if (amt <= 0) return res.status(400).json({ error: 'ပမာဏ ထည့်ပါ' });
  const day = /^\d{4}-\d{2}-\d{2}$/.test(String(spent_on || '')) ? spent_on : (cur.spent_on || ymdLocal());
  const cat = String(category).trim();
  if (cat) db.prepare('INSERT OR IGNORE INTO expense_categories (name) VALUES (?)').run(cat);
  db.prepare(`UPDATE expenses SET category = ?, amount = ?, note = ?, spent_on = ?, method = ?, vendor = ?
    WHERE id = ?`)
    .run(cat, amt, String(note).trim(), day, method === 'bank' ? 'bank' : 'cash', String(vendor).trim(), id);
  broadcast('expenses');
  res.json({ ok: true });
});

financeRouter.delete('/api/expenses/:id', (req, res) => {
  db.prepare('DELETE FROM expenses WHERE id = ?').run(Number(req.params.id));
  broadcast('expenses');
  res.json({ ok: true });
});

/* ---------------- payment methods (ငွေချေမျိုးအစားများ) ---------------- */
financeRouter.get('/api/payment-methods', (req, res) => {
  res.json(db.prepare(`
    SELECT m.id, m.code, m.name, m.sort,
           (SELECT COUNT(*) FROM payments p JOIN orders o ON o.id = p.order_id
             WHERE p.method = m.code AND o.status = 'paid') AS count,
           (SELECT COALESCE(SUM(p.amount), 0) FROM payments p JOIN orders o ON o.id = p.order_id
             WHERE p.method = m.code AND o.status = 'paid') AS amount
    FROM payment_methods m ORDER BY m.sort, m.id
  `).all());
});

financeRouter.post('/api/payment-methods', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'အမျိုးအစား အမည် ထည့်ပါ' });
  if (name.length > 40) return res.status(400).json({ error: 'အမည် ရှည်လွန်းနေပါသည်' });
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'pm';
  let code = base;
  for (let n = 2; db.prepare('SELECT 1 FROM payment_methods WHERE code = ?').get(code); n++) code = `${base}-${n}`;
  const sort = db.prepare('SELECT COALESCE(MAX(sort), 0) AS s FROM payment_methods').get().s + 10;
  try {
    const r = db.prepare('INSERT INTO payment_methods (code, name, sort) VALUES (?, ?, ?)').run(code, name, sort);
    broadcast('payments');
    res.json({ ok: true, id: Number(r.lastInsertRowid), code });
  } catch {
    res.status(409).json({ error: 'အမျိုးအစား ရှိပြီးသားပါ' });
  }
});

financeRouter.patch('/api/payment-methods/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'အမျိုးအစား မတွေ့ပါ' });
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'အမျိုးအစား အမည် ထည့်ပါ' });
  if (name.length > 40) return res.status(400).json({ error: 'အမည် ရှည်လွန်းနေပါသည်' });
  try {
    db.prepare('UPDATE payment_methods SET name = ? WHERE id = ?').run(name, cur.id);
  } catch {
    return res.status(409).json({ error: 'အမျိုးအစား ရှိပြီးသားပါ' });
  }
  broadcast('payments');
  res.json({ ok: true });
});

financeRouter.delete('/api/payment-methods/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM payment_methods WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'အမျိုးအစား မတွေ့ပါ' });
  const used = db.prepare('SELECT COUNT(*) AS c FROM payments WHERE method = ?').get(cur.code).c;
  if (used) return res.status(409).json({ error: `ဤအမျိုးအစားကို ငွေချေမှု ${used} ခု အသုံးပြုနေပါသည် — ဖျက်မရပါ` });
  if (db.prepare('SELECT COUNT(*) AS c FROM payment_methods').get().c <= 1) {
    return res.status(409).json({ error: 'အနည်းဆုံး ငွေချေမျိုးအစား တစ်ခု ထားရှိရပါမည်' });
  }
  db.prepare('DELETE FROM payment_methods WHERE id = ?').run(cur.id);
  broadcast('payments');
  res.json({ ok: true });
});


export function shiftSummary(shift) {
  if (!shift) return null;
  const args = [shift.opened_at];
  let endSql = '';
  if (shift.closed_at) { endSql = 'AND p.paid_at <= ?'; args.push(shift.closed_at); }
  const byMethod = db.prepare(`
    SELECT p.method, COALESCE(m.name, p.method) AS method_name, SUM(p.amount) AS amount, COUNT(*) AS count
    FROM payments p JOIN orders o ON o.id = p.order_id
    LEFT JOIN payment_methods m ON m.code = p.method
    WHERE p.paid_at >= ? AND o.status = 'paid' ${endSql}
    GROUP BY p.method, m.name ORDER BY amount DESC
  `).all(...args);
  const cash = byMethod.find(m => m.method === 'cash')?.amount || 0;
  const orders = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(total), 0) AS total FROM orders
    WHERE status = 'paid' AND closed_at >= ? ${shift.closed_at ? 'AND closed_at <= ?' : ''}
  `).get(...(shift.closed_at ? [shift.opened_at, shift.closed_at] : [shift.opened_at]));
  const expArgs = [shift.opened_at];
  if (shift.closed_at) expArgs.push(shift.closed_at);
  // Intentionally uses created_at (not spent_on): expectedCash tracks cash that physically
  // left the till drawer during this shift window, even if the expense is backdated.
  const expenseCash = db.prepare(`
    SELECT COALESCE(SUM(amount), 0) AS amount FROM expenses
    WHERE method = 'cash' AND created_at >= ? ${shift.closed_at ? 'AND created_at <= ?' : ''}
  `).get(...expArgs).amount;
  const creditArgs = [shift.opened_at];
  if (shift.closed_at) creditArgs.push(shift.closed_at);
  const creditByMethod = db.prepare(`
    SELECT cp.method, COALESCE(m.name, cp.method) AS method_name, SUM(cp.amount) AS amount, COUNT(*) AS count
    FROM credit_payments cp LEFT JOIN payment_methods m ON m.code = cp.method
    WHERE cp.paid_at >= ? ${shift.closed_at ? 'AND cp.paid_at <= ?' : ''}
    GROUP BY cp.method, m.name ORDER BY amount DESC
  `).all(...creditArgs);
  const creditCash = creditByMethod.find(m => m.method === 'cash')?.amount || 0;
  const creditTotal = creditByMethod.reduce((s, m) => s + m.amount, 0);
  const expectedCash = shift.opening_cash + cash + creditCash - expenseCash;
  return {
    shift, byMethod, cash, expenseCash, creditByMethod, creditCash, creditTotal,
    orderCount: orders.c, sales: orders.total,
    expectedCash,
    difference: shift.closing_cash != null ? shift.closing_cash - expectedCash : null
  };
}

export function currentShift() {
  const shift = db.prepare('SELECT * FROM shifts WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1').get();
  return shiftSummary(shift);
}

financeRouter.get('/api/shifts/current', (req, res) => res.json(currentShift()));

financeRouter.get('/api/shifts', (req, res) => {
  const { limit, offset } = pageParams(req, { limit: 60, max: 300 });
  const total = db.prepare('SELECT COUNT(*) AS c FROM shifts').get().c;
  const rows = db.prepare(`
    SELECT s.*, st.name AS staff_name FROM shifts s
    LEFT JOIN staff st ON st.id = s.staff_id
    ORDER BY s.id DESC LIMIT ? OFFSET ?
  `).all(limit, offset);
  sendPaged(res, rows.map(s => ({ ...shiftSummary(s), staff_name: s.staff_name })), total);
});

financeRouter.post('/api/shifts/open', (req, res) => {
  const open = db.prepare('SELECT id FROM shifts WHERE closed_at IS NULL LIMIT 1').get();
  if (open) return res.status(400).json({ error: 'ဆိုင် ဖွင့်ထားပြီးသားပါ' });
  const body = req.body || {};
  const r = db.prepare('INSERT INTO shifts (staff_id, opening_cash) VALUES (?, ?)')
    .run(req.staff.id, Math.round(Number(body.opening_cash) || 0));
  broadcast('shifts');
  res.json({ id: r.lastInsertRowid });
});

financeRouter.post('/api/shifts/close', (req, res) => {
  const shift = db.prepare('SELECT * FROM shifts WHERE closed_at IS NULL ORDER BY id DESC LIMIT 1').get();
  if (!shift) return res.status(400).json({ error: 'ဖွင့်ထားသော ဆိုင် မရှိပါ' });
  const body = req.body || {};
  const closing = Math.round(Number(body.closing_cash) || 0);
  db.prepare("UPDATE shifts SET closed_at = datetime('now','localtime'), closing_cash = ?, note = ? WHERE id = ?")
    .run(closing, body.note || '', shift.id);
  const summary = shiftSummary(db.prepare('SELECT * FROM shifts WHERE id = ?').get(shift.id));
  broadcast('shifts');
  res.json(summary);
});

