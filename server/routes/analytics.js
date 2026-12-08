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

/* ---------- period comparison: current window vs the one just before it ----------
   One endpoint the owner's phone screen opens on: today vs yesterday, this week
   vs last week, this month vs last month. The client only passes from/to — the
   previous window of the same length is derived here so both sides can never
   drift apart. Money math matches the shift ledgers verified end to end. */

function periodStats(from, to) {
  const args = [from, to];
  const sales = db.prepare(`
    SELECT COUNT(*) AS orders,
      COALESCE(SUM(subtotal), 0) AS subtotal,
      COALESCE(SUM(discount), 0) AS discount,
      COALESCE(SUM(tax + service), 0) AS surcharges,
      COALESCE(SUM(total), 0) AS total
    FROM orders WHERE status = 'paid' AND date(closed_at) BETWEEN ? AND ?
  `).get(...args);
  const cogs = int(db.prepare(`
    SELECT COALESCE(SUM(-m.qty * COALESCE(m.unit_cost, 0)), 0) AS v
    FROM stock_moves m
    WHERE m.type = 'sale' AND m.deleted_at IS NULL AND date(m.created_at) BETWEEN ? AND ?
  `).get(...args).v);
  const expenses = int(db.prepare(
    'SELECT COALESCE(SUM(amount), 0) AS v FROM expenses WHERE date(created_at) BETWEEN ? AND ?'
  ).get(...args).v);
  const voided = db.prepare(`
    SELECT COUNT(*) AS c, COALESCE(SUM(total), 0) AS v
    FROM orders WHERE status = 'void' AND date(closed_at) BETWEEN ? AND ?
  `).get(...args);
  const methods = db.prepare(`
    SELECT p.method, COALESCE(m.name, p.method) AS name,
      SUM(p.amount) AS amount, COUNT(DISTINCT p.order_id) AS orders
    FROM payments p
    JOIN orders o ON o.id = p.order_id AND o.status = 'paid'
    LEFT JOIN payment_methods m ON m.code = p.method
    WHERE date(p.paid_at) BETWEEN ? AND ?
    GROUP BY p.method, COALESCE(m.name, p.method)
    ORDER BY amount DESC
  `).all(...args);
  const revenue = int(sales.total);
  const orders = Number(sales.orders) || 0;
  const gross = revenue - cogs;
  return {
    orders,
    subtotal: int(sales.subtotal),
    discount: int(sales.discount),
    total: revenue,
    avg_ticket: orders ? Math.round(revenue / orders) : 0,
    cogs,
    gross_profit: gross,
    gross_margin_pct: revenue > 0 ? Math.round((gross / revenue) * 1000) / 10 : 0,
    expenses,
    net: gross - expenses,
    voided_orders: Number(voided.c) || 0,
    voided_amount: int(voided.v),
    methods: methods.map((m) => ({ method: m.method, name: m.name, amount: int(m.amount), orders: Number(m.orders) || 0 }))
  };
}

// one row per calendar day in the window (zero-filled) so charts keep their shape
function daySeries(from, to) {
  const rows = db.prepare(`
    SELECT date(closed_at) AS date, COUNT(*) AS orders, SUM(total) AS total
    FROM orders WHERE status = 'paid' AND date(closed_at) BETWEEN ? AND ?
    GROUP BY date(closed_at)
  `).all(from, to);
  const byDate = new Map(rows.map((r) => [r.date, { orders: Number(r.orders) || 0, total: int(r.total) }]));
  const out = [];
  const end = new Date(`${to}T00:00:00`);
  for (let d = new Date(`${from}T00:00:00`); d <= end; d.setDate(d.getDate() + 1)) {
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    out.push({ date: key, ...(byDate.get(key) || { orders: 0, total: 0 }) });
  }
  return out;
}

const YMD = /^\d{4}-\d{2}-\d{2}$/;

function shiftDate(ymd, days) {
  return ymdLocal(new Date(new Date(`${ymd}T00:00:00`).getTime() + days * 86400000));
}

function pctChange(cur, prev) {
  if (!Number.isFinite(cur) || !Number.isFinite(prev)) return null;
  if (prev === 0) return cur > 0 ? 100 : null;
  return Math.round(((cur - prev) / prev) * 1000) / 10;
}

analyticsRouter.get('/api/analytics/compare', (req, res) => {
  try {
    if (!YMD.test(String(req.query.from || '')) || !YMD.test(String(req.query.to || ''))) {
      return res.status(400).json({ error: 'နေ့စွဲ ရွေးပါ' });
    }
    const from = String(req.query.from);
    const to = String(req.query.to);
    if (Date.parse(to) < Date.parse(from)) return res.status(400).json({ error: 'ရက်အစဉ် မမှန်ပါ' });
    const length = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1;
    if (length > 366) return res.status(400).json({ error: 'ကာလ ရှည်လွန်းပါသည်' });
    const prevTo = shiftDate(from, -1);
    const prevFrom = shiftDate(prevTo, -(length - 1));
    const current = periodStats(from, to);
    const previous = periodStats(prevFrom, prevTo);
    const delta = {};
    for (const key of ['orders', 'subtotal', 'discount', 'total', 'avg_ticket', 'cogs', 'gross_profit', 'expenses', 'voided_orders', 'voided_amount']) {
      delta[key] = pctChange(current[key], previous[key]);
    }
    delta.net = pctChange(current.net, previous.net);
    /* method split aligned by code, so the table has one row per payment method */
    const prevBy = new Map(previous.methods.map((m) => [m.method, m.amount]));
    const methods = [...current.methods].map((m) => ({
      ...m,
      prev_amount: int(prevBy.get(m.method) || 0),
      pct: pctChange(m.amount, prevBy.get(m.method) || 0)
    }));
    for (const m of previous.methods) {
      if (!(m.method in Object.fromEntries(methods.map((x) => [x.method, 1])))) {
        methods.push({ method: m.method, name: m.name, amount: 0, orders: 0, prev_amount: m.amount, pct: pctChange(0, m.amount) });
      }
    }
    res.json({
      from, to, prev_from: prevFrom, prev_to: prevTo, length,
      current, previous, delta,
      methods,
      series: { current: daySeries(from, to), previous: daySeries(prevFrom, prevTo) }
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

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

/* ---------- stock & cost summary: where the money went between purchase and plate ----------
   The owner's outlier question — စတော့ထဲ ဘာကျန်လဲ၊ အဝယ်မှာ ဘယ်လောက်ဝင်လဲ၊ ဟင်းချက်ရာခိုင်နှုန်း
   ဘယ်ဟင်းက ကုန်ကျဆုံးလဲ၊ ဖြုန်း/လျော့တာ ဘယ်လောက်လဲ။ One window, one endpoint. */

function costsSummary(from, to) {
  const args = [from, to];
  const revenue = int(db.prepare(`
    SELECT COALESCE(SUM(total), 0) AS v FROM orders WHERE status = 'paid' AND date(closed_at) BETWEEN ? AND ?
  `).get(...args).v);

  /* shelf: what the storeroom is holding right now (moving-average cost × qty) */
  const inv = db.prepare(`
    SELECT COUNT(*) AS items,
      COALESCE(SUM(qty * cost), 0) AS value,
      COALESCE(SUM(CASE WHEN qty <= reorder_level THEN 1 ELSE 0 END), 0) AS low_count
    FROM inventory_items WHERE deleted_at IS NULL
  `).get();
  const lowList = db.prepare(`
    SELECT id, name, unit, qty, reorder_level, cost
    FROM inventory_items
    WHERE deleted_at IS NULL AND qty <= reorder_level
    ORDER BY (CASE WHEN qty <= 0 THEN 0 WHEN reorder_level > 0 THEN qty / reorder_level ELSE 1 END), name
    LIMIT 15
  `).all();

  /* flow through the window: sold, wasted, shorted, bought */
  const moves = db.prepare(`
    SELECT
      COALESCE(SUM(CASE WHEN m.type = 'sale' THEN -m.qty * COALESCE(m.unit_cost, 0) END), 0) AS cogs,
      COALESCE(SUM(CASE WHEN m.type = 'waste' THEN -m.qty * COALESCE(m.unit_cost, 0) END), 0) AS waste_cost,
      COALESCE(SUM(CASE WHEN m.type = 'adjust' AND m.qty < 0 THEN -m.qty * COALESCE(m.unit_cost, 0) END), 0) AS shortage_cost,
      COALESCE(SUM(CASE WHEN m.type IN ('out', 'transfer') THEN -m.qty * COALESCE(m.unit_cost, 0) END), 0) AS other_cost
    FROM stock_moves m
    WHERE m.deleted_at IS NULL AND date(m.created_at) BETWEEN ? AND ?
  `).get(...args);
  const cogs = int(moves.cogs);
  const wasteCost = int(moves.waste_cost);
  const shortageCost = int(moves.shortage_cost);
  const lossCost = wasteCost + shortageCost;

  /* purchases: posted GRNs in the window, split paid vs on credit */
  const purchase = db.prepare(`
    SELECT COALESCE(SUM(invoice_total - COALESCE(discount, 0)), 0) AS total,
      COALESCE(SUM(paid_amount), 0) AS paid,
      COUNT(*) AS count
    FROM goods_receipts WHERE status = 'posted' AND date(received_at) BETWEEN ? AND ?
  `).get(...args);
  const purchased = int(purchase.total);
  const purchasedUnpaid = Math.max(0, purchased - int(purchase.paid));

  /* kitchen: which ingredients ate the most money */
  const topItems = db.prepare(`
    SELECT m.item_id, i.name, i.unit, i.qty AS stock_qty, i.reorder_level,
      COALESCE(SUM(CASE WHEN m.type = 'sale' THEN -m.qty END), 0) AS sale_qty,
      COALESCE(SUM(CASE WHEN m.type = 'sale' THEN -m.qty * COALESCE(m.unit_cost, 0) END), 0) AS cogs,
      COALESCE(SUM(CASE WHEN m.type = 'waste' THEN -m.qty END), 0) AS waste_qty,
      COALESCE(SUM(CASE WHEN m.type = 'purchase' THEN m.qty END), 0) AS purchase_qty
    FROM stock_moves m
    JOIN inventory_items i ON i.id = m.item_id
    WHERE m.deleted_at IS NULL AND date(m.created_at) BETWEEN ? AND ?
    GROUP BY m.item_id
    HAVING cogs > 0 OR sale_qty != 0
    ORDER BY cogs DESC
    LIMIT 12
  `).all(...args).map((r) => {
    const basis = num(r.sale_qty) + num(r.waste_qty);
    return {
      item_id: r.item_id, name: r.name, unit: r.unit,
      stock_qty: roundQty(r.stock_qty), reorder_level: roundQty(r.reorder_level),
      sale_qty: roundQty(r.sale_qty), purchase_qty: roundQty(r.purchase_qty),
      waste_qty: roundQty(r.waste_qty), cogs: int(r.cogs),
      waste_pct: basis > 0 ? Math.round((num(r.waste_qty) / basis) * 1000) / 10 : 0
    };
  });

  /* out-of-pocket: expenses grouped by category */
  const expRows = db.prepare(`
    SELECT category, COALESCE(SUM(amount), 0) AS total, COUNT(*) AS n
    FROM expenses WHERE date(created_at) BETWEEN ? AND ?
    GROUP BY category ORDER BY total DESC
  `).all(...args);
  const expenses = int(expRows.reduce((s, r) => s + Number(r.total) || 0, 0));

  return {
    revenue,
    inventory: { items: Number(inv.items) || 0, value: int(inv.value), low_count: Number(inv.low_count) || 0, low_list: lowList },
    cogs, waste_cost: wasteCost, shortage_cost: shortageCost, loss_cost: lossCost,
    loss_pct: revenue > 0 ? Math.round((lossCost / revenue) * 1000) / 10 : null,
    purchase: { total: purchased, unpaid: purchasedUnpaid, count: Number(purchase.count) || 0 },
    top_items: topItems,
    expenses: { total: expenses, pct_of_revenue: revenue > 0 ? Math.round((expenses / revenue) * 1000) / 10 : null, by_category: expRows.map((r) => ({ category: r.category, total: int(r.total), n: Number(r.n) || 0 })) }
  };
}

analyticsRouter.get('/api/analytics/costs', (req, res) => {
  try {
    const fromQ = String(req.query.from || '');
    const toQ = String(req.query.to || '');
    let from, to;
    if (YMD.test(fromQ) && YMD.test(toQ)) {
      if (Date.parse(toQ) < Date.parse(fromQ)) return res.status(400).json({ error: 'ရက်အစဉ် မမှန်ပါ' });
      from = fromQ; to = toQ;
    } else {
      const days = windowDays(req.query.days, 30);
      to = ymdLocal(new Date());
      from = sinceDate(days);
    }
    if (Date.parse(to) - Date.parse(from) > 366 * 86400000) return res.status(400).json({ error: 'ကာလ ရှည်လွန်းပါသည်' });
    res.json({ from, to, ...costsSummary(from, to) });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});
