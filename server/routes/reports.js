import { Router } from 'express';
import { db, getSettings } from '../db.js';
import { ymdLocal } from '../utils/helpers.js';

export const reportsRouter = Router();

reportsRouter.get('/api/reports/summary', (req, res) => {
  const date = req.query.date || ymdLocal();
  const orders = db.prepare("SELECT * FROM orders WHERE status='paid' AND date(closed_at)=?").all(date);
  const ids = orders.map(o => o.id);
  const total = orders.reduce((s, o) => s + o.total, 0);
  const discount = orders.reduce((s, o) => s + o.discount, 0);
  const tax = orders.reduce((s, o) => s + o.tax, 0);
  const service = orders.reduce((s, o) => s + o.service, 0);
  const byMethod = ids.length ? db.prepare(`
    SELECT p.method, COALESCE(m.name, p.method) AS method_name, SUM(p.amount) AS amount, COUNT(*) AS count
    FROM payments p LEFT JOIN payment_methods m ON m.code = p.method
    WHERE p.order_id IN (${ids.map(() => '?').join(',')}) GROUP BY p.method, m.name ORDER BY amount DESC
  `).all(...ids) : [];
  const topItems = ids.length ? db.prepare(`
    SELECT name, SUM(qty) AS qty, SUM(price*qty) AS amount FROM order_items
    WHERE order_id IN (${ids.map(() => '?').join(',')}) AND status != 'cancelled'
    GROUP BY name ORDER BY qty DESC LIMIT 10
  `).all(...ids) : [];
  const byHour = ids.length ? db.prepare(`
    SELECT substr(closed_at,12,2) AS hour, COUNT(*) AS orders, SUM(total) AS amount
    FROM orders WHERE id IN (${ids.map(() => '?').join(',')}) GROUP BY hour ORDER BY hour
  `).all(...ids) : [];
  const expenseDay = "COALESCE(NULLIF(spent_on, ''), date(created_at))";
  const expenses = db.prepare(`SELECT COALESCE(SUM(amount),0) AS amount FROM expenses WHERE ${expenseDay}=?`).get(date).amount;
  const expenseByCategory = db.prepare(`
    SELECT category, SUM(amount) AS amount FROM expenses WHERE ${expenseDay}=?
    GROUP BY category ORDER BY amount DESC
  `).all(date);
  const openCount = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status='open'").get().c;
  const creditOutstanding = db.prepare("SELECT COALESCE(SUM(amount - paid),0) AS amount FROM credits WHERE settled_at IS NULL").get().amount;
  const costRow = ids.length ? db.prepare(`
    SELECT COALESCE(SUM(COALESCE(m.cost, 0) * oi.qty), 0) AS cost,
           COALESCE(SUM(CASE WHEN m.id IS NULL OR COALESCE(m.cost, 0) <= 0 THEN 1 ELSE 0 END), 0) AS missing
    FROM order_items oi
    LEFT JOIN menu_items m ON m.id = oi.item_id OR (oi.item_id IS NULL AND m.name = oi.name)
    WHERE oi.order_id IN (${ids.map(() => '?').join(',')}) AND oi.status != 'cancelled'
  `).get(...ids) : { cost: 0, missing: 0 };
  const cost = costRow.cost;
  const netSales = orders.reduce((s, o) => s + o.subtotal - o.discount, 0);
  const profit = netSales - cost;
  const netProfit = profit - expenses;
  const creditPaid = db.prepare("SELECT COALESCE(SUM(amount),0) AS amount FROM credit_payments WHERE date(paid_at)=?").get(date).amount;
  const alcohol = ids.length ? db.prepare(`
    SELECT COALESCE(SUM(oi.price * oi.qty), 0) AS amount, COALESCE(SUM(oi.qty), 0) AS qty
    FROM order_items oi JOIN menu_items m ON m.id = oi.item_id
    WHERE oi.order_id IN (${ids.map(() => '?').join(',')}) AND oi.status != 'cancelled' AND m.is_alcohol = 1
  `).get(...ids) : { amount: 0, qty: 0 };
  const recentOrders = db.prepare(`
    SELECT o.id, o.order_no, o.type, o.status, o.total, o.source, o.opened_at, t.name AS table_name,
           (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.status != 'cancelled') AS item_count
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id
    ORDER BY o.id DESC LIMIT 8
  `).all();
  const weeklyTrend = db.prepare(`
    SELECT date(closed_at) AS date, COUNT(*) AS orders, COALESCE(SUM(total), 0) AS total
    FROM orders WHERE status='paid' AND date(closed_at) >= date(? , '-6 days') AND date(closed_at) <= ?
    GROUP BY date(closed_at) ORDER BY date(closed_at)
  `).all(date, date);
  const onlineOrderCount = db.prepare("SELECT COUNT(*) AS c FROM orders WHERE source = 'online' AND status = 'open'").get().c;

  res.json({
    date, orderCount: orders.length, total, discount, tax, service, expenses, creditOutstanding,
    netSales, cost, profit, margin: netSales ? Math.round(profit / netSales * 100) : 0,
    netProfit, netMargin: netSales ? Math.round(netProfit / netSales * 100) : 0,
    costMissing: Number(costRow.missing) || 0,
    creditPaid, expenseByCategory,
    avg: orders.length ? Math.round(total / orders.length) : 0,
    byMethod, topItems, byHour, openCount, onlineOrderCount,
    alcoholSales: alcohol.amount, alcoholQty: alcohol.qty,
    recentOrders, weeklyTrend
  });
});

reportsRouter.get('/api/reports/daily', (req, res) => {
  const from = req.query.from || ymdLocal();
  const to = req.query.to || from;
  res.json(db.prepare(`
    SELECT date(closed_at) AS date, COUNT(*) AS orders, SUM(subtotal) AS subtotal,
           SUM(discount) AS discount, SUM(total) AS total
    FROM orders WHERE status='paid' AND date(closed_at) BETWEEN ? AND ?
    GROUP BY date(closed_at) ORDER BY date
  `).all(from, to));
});

reportsRouter.get('/api/reports/items', (req, res) => {
  const from = req.query.from || ymdLocal();
  const to = req.query.to || from;
  const alcoholOnly = req.query.alcohol === '1';
  res.json(db.prepare(`
    SELECT oi.name, SUM(oi.qty) AS qty, SUM(oi.price*oi.qty) AS amount,
           COALESCE(SUM(COALESCE(m.cost, 0) * oi.qty), 0) AS cost
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    LEFT JOIN menu_items m ON m.id = oi.item_id
    WHERE o.status='paid' AND date(o.closed_at) BETWEEN ? AND ? AND oi.status != 'cancelled'
      ${alcoholOnly ? 'AND m.is_alcohol = 1' : ''}
    GROUP BY oi.name ORDER BY amount DESC
  `).all(from, to));
});

/* ဝန်ထမ်စွမ်စိုဟောင်ရွန် — who sold what, who gave discounts, who voided
   Sold = orders the staff opened. Void = bills they killed (voided_by). Item
   cancels come from the audit log, keyed by name because old rows may have no
   staff_id. Zero rows stay out; the UI renders 'no data' instead. */
reportsRouter.get('/api/reports/staff', (req, res) => {
  const from = req.query.from || ymdLocal();
  const to = req.query.to || from;
  const int = (v) => Math.round(Number(v) || 0);

  const sold = db.prepare(`
    SELECT s.id AS staff_id, COALESCE(s.name, '—') AS name,
      COUNT(o.id) AS orders, COALESCE(SUM(o.total), 0) AS total,
      COALESCE(SUM(o.discount), 0) AS discount
    FROM orders o LEFT JOIN staff s ON s.id = o.staff_id
    WHERE o.status='paid' AND date(o.closed_at) BETWEEN ? AND ?
    GROUP BY o.staff_id ORDER BY total DESC
  `).all(from, to).map((r) => ({
    ...r, orders: Number(r.orders) || 0, total: int(r.total), discount: int(r.discount),
    avg_ticket: Number(r.orders) ? int(r.total) / Number(r.orders) : 0
  }));

  const voids = db.prepare(`
    SELECT o.voided_by AS staff_id, COALESCE(s.name, '—') AS name, COUNT(*) AS c, COALESCE(SUM(o.total), 0) AS v
    FROM orders o LEFT JOIN staff s ON s.id = o.voided_by
    WHERE o.status='void' AND date(COALESCE(o.closed_at, o.opened_at)) BETWEEN ? AND ?
      AND COALESCE(o.note, '') NOT LIKE '%(merged →%'
    GROUP BY o.voided_by
  `).all(from, to);

  const cancels = db.prepare(`
    SELECT COALESCE(NULLIF(staff_name, ''), '—') AS name,
      COUNT(*) AS c, COALESCE(SUM(amount), 0) AS v
    FROM audit_logs
    WHERE action IN ('item_cancel', 'qty_reduce') AND date(created_at) BETWEEN ? AND ?
    GROUP BY name
  `).all(from, to);

  const voidBy = new Map(voids.map((r) => [r.staff_id, r]));
  const cancelByName = new Map(cancels.map((r) => [r.name, r]));
  const rows = sold.map((r) => ({
    ...r,
    void_orders: Number(voidBy.get(r.staff_id)?.c) || 0,
    void_amount: int(voidBy.get(r.staff_id)?.v),
    cancel_items: Number(cancelByName.get(r.name)?.c) || 0,
    cancel_amount: int(cancelByName.get(r.name)?.v)
  }));
  /* staff who only voided/cancelled (never opened a paid bill) still get a row */
  for (const v of voids) {
    if (rows.some((r) => r.staff_id === v.staff_id)) continue;
    rows.push({ staff_id: v.staff_id, name: v.name, orders: 0, total: 0, discount: 0, avg_ticket: 0,
      void_orders: Number(v.c) || 0, void_amount: int(v.v),
      cancel_items: Number(cancelByName.get(v.name)?.c) || 0, cancel_amount: int(cancelByName.get(v.name)?.v) });
  }
  res.json(rows);
});

/* အရက်/ဘီယာ ရကစဉ် — day-by-day alcohol share of revenue, for beer-garden restocking.
   Amounts come from order_items joined to is_alcohol menu items; zero-filled
   days keep the chart honest on quiet weekdays. */
reportsRouter.get('/api/reports/alcohol', (req, res) => {
  const from = req.query.from || ymdLocal();
  const to = req.query.to || from;
  if (Date.parse(to) < Date.parse(from)) return res.status(400).json({ error: 'ရက်အစဉ် မမှန်ပါ' });
  if (Date.parse(to) - Date.parse(from) > 366 * 86400000) return res.status(400).json({ error: 'ကာလ ရည်လွန်ပါသွား' });
  const int = (v) => Math.round(Number(v) || 0);

  const daily = db.prepare(`
    SELECT date(o.closed_at) AS d,
      COALESCE(SUM(CASE WHEN m.is_alcohol = 1 THEN ROUND(oi.price * oi.qty) END), 0) AS alc,
      COUNT(DISTINCT CASE WHEN m.is_alcohol = 1 THEN o.id END) AS alc_orders
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    LEFT JOIN menu_items m ON m.id = oi.item_id
    WHERE o.status='paid' AND date(o.closed_at) BETWEEN ? AND ? AND oi.status != 'cancelled'
    GROUP BY d
  `).all(from, to);
  const totals = db.prepare(`
    SELECT date(closed_at) AS d, COALESCE(SUM(total), 0) AS t
    FROM orders WHERE status='paid' AND date(closed_at) BETWEEN ? AND ?
    GROUP BY d
  `).all(from, to);

  const totBy = new Map(totals.map((r) => [r.d, int(r.t)]));
  const alcBy = new Map(daily.map((r) => [r.d, { alc: int(r.alc), orders: Number(r.alc_orders) || 0 }]));
  const series = [];
  const end = new Date(`${to}T00:00:00`);
  for (let d = new Date(`${from}T00:00:00`); d <= end; d.setDate(d.getDate() + 1)) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const a = alcBy.get(key) || { alc: 0, orders: 0 };
    const t = totBy.get(key) || 0;
    series.push({ date: key, alcohol: a.alc, total: t, orders: a.orders, pct: t > 0 ? Math.round((a.alc / t) * 1000) / 10 : null });
  }

  const items = db.prepare(`
    SELECT oi.name, SUM(oi.qty) AS qty, COALESCE(SUM(ROUND(oi.price * oi.qty)), 0) AS amount
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    JOIN menu_items m ON m.id = oi.item_id AND m.is_alcohol = 1
    WHERE o.status='paid' AND date(o.closed_at) BETWEEN ? AND ? AND oi.status != 'cancelled'
    GROUP BY oi.name ORDER BY amount DESC LIMIT 12
  `).all(from, to).map((r) => ({ name: r.name, qty: Number(r.qty) || 0, amount: int(r.amount) }));

  const sum = series.reduce((s, r) => ({ alc: s.alc + r.alcohol, t: s.t + r.total, days: s.days + (r.alcohol > 0 ? 1 : 0) }), { alc: 0, t: 0, days: 0 });
  res.json({
    from, to,
    summary: { alcohol_total: sum.alc, total: sum.t, pct: sum.t > 0 ? Math.round((sum.alc / sum.t) * 1000) / 10 : null, days_sold: sum.days },
    series, items
  });
});

reportsRouter.get('/api/reports/voids', (req, res) => {
  const from = req.query.from || ymdLocal();
  const to = req.query.to || from;
  const auditLogs = db.prepare(`
    SELECT a.*, COALESCE(NULLIF(a.staff_name, ''), s.name, '—') AS actor_name
    FROM audit_logs a
    LEFT JOIN staff s ON s.id = a.staff_id
    WHERE date(a.created_at) BETWEEN ? AND ?
      AND a.action IN ('order_void', 'paid_void', 'item_cancel', 'qty_reduce')
    ORDER BY a.id DESC
    LIMIT 200
  `).all(from, to);

  // the panel list is capped, so the totals come from an uncapped aggregate
  const agg = db.prepare(`
    SELECT
      SUM(CASE WHEN action IN ('order_void', 'paid_void') THEN 1 ELSE 0 END) AS void_count,
      SUM(CASE WHEN action IN ('order_void', 'paid_void') THEN COALESCE(amount, 0) ELSE 0 END) AS void_amount,
      SUM(CASE WHEN action IN ('item_cancel', 'qty_reduce') THEN 1 ELSE 0 END) AS cancel_count,
      SUM(CASE WHEN action IN ('item_cancel', 'qty_reduce') THEN COALESCE(amount, 0) ELSE 0 END) AS cancel_amount
    FROM audit_logs
    WHERE date(created_at) BETWEEN ? AND ?
      AND action IN ('order_void', 'paid_void', 'item_cancel', 'qty_reduce')
  `).get(from, to);

  const cancelledItems = db.prepare(`
    SELECT oi.id, oi.order_id, oi.name, oi.price, oi.qty, oi.cancel_reason, oi.cancelled_at,
           o.order_no, t.name AS table_name, s.name AS cancelled_by_name
    FROM order_items oi
    JOIN orders o ON o.id = oi.order_id
    LEFT JOIN tables t ON t.id = o.table_id
    LEFT JOIN staff s ON s.id = oi.cancelled_by
    WHERE oi.status = 'cancelled'
      AND date(COALESCE(NULLIF(oi.cancelled_at, ''), oi.created_at)) BETWEEN ? AND ?
    ORDER BY COALESCE(oi.cancelled_at, oi.created_at) DESC, oi.id DESC
    LIMIT 100
  `).all(from, to);

  const voidedOrders = db.prepare(`
    SELECT o.id, o.order_no, o.type, o.total, o.opened_at, o.closed_at,
           COALESCE(NULLIF(o.void_reason, ''), o.note) AS reason,
           t.name AS table_name, COALESCE(vs.name, s.name, '—') AS staff_name
    FROM orders o
    LEFT JOIN tables t ON t.id = o.table_id
    LEFT JOIN staff vs ON vs.id = o.voided_by
    LEFT JOIN staff s ON s.id = o.staff_id
    WHERE o.status = 'void'
      AND COALESCE(o.note, '') NOT LIKE '%(merged →%'
      AND date(COALESCE(o.closed_at, o.opened_at)) BETWEEN ? AND ?
    ORDER BY o.id DESC
    LIMIT 100
  `).all(from, to);

  const voidedAgg = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(o.total), 0) AS v
    FROM orders o
    WHERE o.status = 'void'
      AND COALESCE(o.note, '') NOT LIKE '%(merged →%'
      AND date(COALESCE(o.closed_at, o.opened_at)) BETWEEN ? AND ?
  `).get(from, to);

  const hasAudit = Number(agg.void_count || 0) + Number(agg.cancel_count || 0) > 0;
  const round = (v) => Math.round(Number(v) || 0);
  const itemCancelAmount = hasAudit
    ? round(agg.cancel_amount)
    : cancelledItems.reduce((s, c) => s + Math.round(c.price * c.qty), 0);
  // orders is the canonical void source so Compare / Performance / Reports agree
  const orderVoidCount = Number(voidedAgg.c) || 0;
  const orderVoidAmount = round(voidedAgg.v);

  res.json({
    auditLogs,
    cancelledItems,
    voidedOrders,
    summary: {
      itemCancelCount: hasAudit ? Number(agg.cancel_count) : cancelledItems.length,
      itemCancelAmount,
      orderVoidCount,
      orderVoidAmount
    }
  });
});

