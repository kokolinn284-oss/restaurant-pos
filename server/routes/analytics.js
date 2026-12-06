import { Router } from 'express';
import { db } from '../db.js';
import { ymdLocal, roundQty } from '../utils/helpers.js';

export const analyticsRouter = Router();

const int = (v) => Math.round(Number(v) || 0);
const num = (v) => Number(v) || 0;

function windowDays(raw, fallback = 30) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(365, Math.max(1, n));
}

function sinceDate(days) {
  return ymdLocal(new Date(Date.now() - (days - 1) * 86400000));
}

/* ---------- usage variance: what recipes say vs what the shelf lost ---------- */

function usageVariance(since) {
  const rows = db.prepare(`
    SELECT m.item_id, i.name, i.unit, i.cost,
      COALESCE(SUM(CASE WHEN m.type = 'sale' THEN -m.qty END), 0) AS sale_qty,
      COALESCE(SUM(CASE WHEN m.type = 'waste' THEN -m.qty END), 0) AS waste_qty,
      COALESCE(SUM(CASE WHEN m.type IN ('out', 'transfer') THEN -m.qty END), 0) AS other_qty,
      COALESCE(SUM(CASE WHEN m.type = 'adjust' AND m.qty < 0 THEN -m.qty END), 0) AS shortage_qty,
      COALESCE(SUM(CASE WHEN m.type = 'adjust' AND m.qty > 0 THEN m.qty END), 0) AS surplus_qty,
      COALESCE(SUM(CASE WHEN m.type = 'purchase' THEN m.qty END), 0) AS purchase_qty,
      COALESCE(SUM(CASE WHEN m.type = 'sale' THEN -m.qty * COALESCE(m.unit_cost, 0) END), 0) AS cogs,
      COALESCE(SUM(CASE WHEN m.type = 'waste' THEN -m.qty * COALESCE(m.unit_cost, 0) END), 0) AS waste_cost,
      COALESCE(SUM(CASE WHEN m.type = 'adjust' AND m.qty < 0 THEN -m.qty * COALESCE(m.unit_cost, 0) END), 0) AS shortage_cost
    FROM stock_moves m
    JOIN inventory_items i ON i.id = m.item_id
    WHERE m.deleted_at IS NULL AND date(m.created_at) >= ?
    GROUP BY m.item_id
    ORDER BY (waste_cost + shortage_cost) DESC, cogs DESC
  `).all(since);

  return rows.map((r) => {
    const lossQty = num(r.waste_qty) + num(r.shortage_qty) - num(r.surplus_qty);
    const lossCost = int(num(r.waste_cost) + num(r.shortage_cost));
    const basis = num(r.sale_qty) + num(r.waste_qty) + num(r.shortage_qty);
    return {
      item_id: r.item_id, name: r.name, unit: r.unit,
      sale_qty: roundQty(r.sale_qty), waste_qty: roundQty(r.waste_qty), other_qty: roundQty(r.other_qty),
      shortage_qty: roundQty(r.shortage_qty), surplus_qty: roundQty(r.surplus_qty),
      purchase_qty: roundQty(r.purchase_qty),
      loss_qty: roundQty(lossQty), loss_cost: lossCost,
      cogs: int(r.cogs), waste_cost: int(r.waste_cost), shortage_cost: int(r.shortage_cost),
      /* how much of what left the shelf was not sold: the share the owner eats */
      loss_pct: basis > 0 ? Math.round((lossQty / basis) * 1000) / 10 : 0
    };
  });
}

function revenue(since) {
  const row = db.prepare(`
    SELECT COALESCE(SUM(total), 0) AS total, COUNT(*) AS orders
    FROM orders WHERE status = 'paid' AND date(closed_at) >= ?
  `).get(since);
  return { revenue: int(row.total), orders: Number(row.orders) || 0 };
}

/* ---------- supplier performance ---------- */

function supplierPerformance(since) {
  const rows = db.prepare(`
    SELECT s.id, s.name,
      COUNT(DISTINCT p.id) AS po_count,
      COALESCE((SELECT SUM(g.invoice_total) FROM goods_receipts g
                WHERE g.supplier_id = s.id AND date(g.received_at) >= ?), 0) AS purchased,
      COALESCE((SELECT SUM(l.amount) FROM supplier_ledger l WHERE l.supplier_id = s.id), 0) AS balance
    FROM suppliers s
    LEFT JOIN purchase_orders p ON p.supplier_id = s.id AND date(p.order_date) >= ?
    GROUP BY s.id
    HAVING po_count > 0 OR purchased > 0
    ORDER BY purchased DESC
  `).all(since, since);

  for (const r of rows) {
    const lead = db.prepare(`
      SELECT AVG(julianday(g.received_at) - julianday(p.order_date)) AS days,
             COUNT(*) AS n,
             SUM(CASE WHEN p.expected_date IS NOT NULL AND date(g.received_at) > date(p.expected_date) THEN 1 ELSE 0 END) AS late
      FROM goods_receipts g JOIN purchase_orders p ON p.id = g.po_id
      WHERE p.supplier_id = ? AND date(g.received_at) >= ?
    `).get(r.id, since);
    const receipts = Number(lead.n) || 0;
    r.avg_lead_days = receipts ? Math.round(num(lead.days) * 10) / 10 : null;
    r.receipts = receipts;
    r.on_time_pct = receipts ? Math.round(((receipts - (Number(lead.late) || 0)) / receipts) * 100) : null;
    r.balance = int(r.balance);
    r.purchased = int(r.purchased);
  }
  return rows;
}

/* ---------- price drift: same item, same supplier, cost moved how much ---------- */

function priceChanges(since, limit = 8) {
  const rows = db.prepare(`
    SELECT g.supplier_id, gi.item_id, gi.unit_cost, g.id AS grn_id, g.received_at
    FROM grn_items gi JOIN goods_receipts g ON g.id = gi.grn_id
    WHERE g.status = 'posted' AND date(g.received_at) >= ?
    ORDER BY g.id
  `).all(since);

  const groups = new Map();
  for (const r of rows) {
    const key = `${r.supplier_id}:${r.item_id}`;
    if (!groups.has(key)) groups.set(key, { supplier_id: r.supplier_id, item_id: r.item_id, first: r, last: r, n: 0 });
    const g = groups.get(key);
    g.last = r;
    g.n += 1;
  }

  const out = [];
  for (const g of groups.values()) {
    if (g.n < 2) continue;
    const from = int(g.first.unit_cost);
    const to = int(g.last.unit_cost);
    if (!from || from === to) continue;
    const pct = Math.round(((to - from) / from) * 1000) / 10;
    const supplier = db.prepare('SELECT name FROM suppliers WHERE id = ?').get(g.supplier_id);
    const item = db.prepare('SELECT name, unit FROM inventory_items WHERE id = ?').get(g.item_id);
    out.push({
      supplier: supplier?.name || '', item: item?.name || '', unit: item?.unit || '',
      from_cost: from, to_cost: to, pct
    });
  }
  return out.sort((a, b) => Math.abs(b.pct) - Math.abs(a.pct)).slice(0, limit);
}

/* ---------- expiry watch ---------- */

function expiringSoon(days = 30, limit = 30) {
  return db.prepare(`
    SELECT gi.id, gi.expiry_date, gi.qty, gi.unit, gi.unit_cost,
           i.name, s.name AS supplier_name, g.grn_no,
           CAST(julianday(gi.expiry_date) - julianday(date('now', 'localtime')) AS INTEGER) AS days_left
    FROM grn_items gi
    JOIN goods_receipts g ON g.id = gi.grn_id
    JOIN inventory_items i ON i.id = gi.item_id
    LEFT JOIN suppliers s ON s.id = g.supplier_id
    WHERE gi.expiry_date IS NOT NULL AND gi.expiry_date != ''
      AND date(gi.expiry_date) <= date('now', 'localtime', ?)
    ORDER BY gi.expiry_date, i.name
    LIMIT ?
  `).all(`+${Math.max(1, Math.min(365, Number(days) || 30))} day`, Math.min(100, Number(limit) || 30));
}

analyticsRouter.get('/api/analytics/summary', (req, res) => {
  try {
    const days = windowDays(req.query.days);
    const since = sinceDate(days);
    const usage = usageVariance(since);
    const rev = revenue(since);
    const totals = {
      ...rev,
      cogs: usage.reduce((s, r) => s + r.cogs, 0),
      waste_cost: usage.reduce((s, r) => s + r.waste_cost, 0),
      shortage_cost: usage.reduce((s, r) => s + r.shortage_cost, 0),
      loss_cost: usage.reduce((s, r) => s + r.loss_cost, 0),
      purchases: int(db.prepare(
        "SELECT COALESCE(SUM(invoice_total), 0) AS v FROM goods_receipts WHERE status = 'posted' AND date(received_at) >= ?"
      ).get(since).v),
      payable: int(db.prepare('SELECT COALESCE(SUM(amount), 0) AS v FROM supplier_ledger').get().v),
      items_tracked: usage.length
    };
    totals.gross_profit = totals.revenue - totals.cogs;
    totals.gross_margin_pct = totals.revenue > 0 ? Math.round((totals.gross_profit / totals.revenue) * 1000) / 10 : 0;
    totals.loss_pct_of_revenue = totals.revenue > 0 ? Math.round((totals.loss_cost / totals.revenue) * 1000) / 10 : 0;

    res.json({
      days, since,
      totals,
      usage: usage.slice(0, 25),
      suppliers: supplierPerformance(since),
      price_changes: priceChanges(since),
      expiring: expiringSoon(Number(req.query.expiry_days) || 30)
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
