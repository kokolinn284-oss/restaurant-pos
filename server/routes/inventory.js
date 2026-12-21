import { Router } from 'express';
import { db, getSettings } from '../db.js';
import { roundQty, ymdLocal } from '../utils/helpers.js';
import { broadcast } from '../services/sse.js';
import { postStockMove, moveDelta, MOVE_TYPES } from '../services/stock.js';
import { countSheet, createStockCount, countDetail, recentCounts } from '../services/counts.js';
import { listCategories, listUnits } from './productsettings.js';
import { logAudit } from '../services/audit-trail.js';
import { RQ } from '../services/audit-reasons.js';

const MOVE_LABEL = {
  in: 'ထည့်', out: 'ထုတ်', sale: 'အရောင်း', sale_cancel: 'အရောင်း ပြန်',
  waste: 'ဖြုန်း', adjust: 'ချိန်ညှိ', purchase: 'အဝယ်', transfer: 'လွှဲပြောင်း'
};

export const inventoryRouter = Router();

function runTx(fn) {
  db.exec('BEGIN');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

const fail = (res, e) => res.status(e.status || 500).json({ error: e.message });

/* A supplier is optional on an item, but a wrong id must never be stored. */
function supplierRef(v) {
  if (v === undefined) return undefined;
  if (v === null || v === '' || Number(v) === 0) return null;
  const id = Number(v);
  if (!db.prepare('SELECT id FROM suppliers WHERE id = ?').get(id)) {
    const err = new Error('ကုန်သည် မတွေ့ပါ');
    err.status = 400;
    throw err;
  }
  return id;
}

function negativeWarning(result) {
  return result.negative
    ? `${result.item.name} လက်ကျန် အနုတ် ဖြစ်နေသည် (${result.balance} ${result.item.unit}) — စာရင်းညှိရန် လိုအပ်ပါသည်`
    : null;
}


inventoryRouter.get('/api/inventory', (req, res) => {
  const items = db.prepare(`
    SELECT i.*, s.name AS supplier_name
    FROM inventory_items i LEFT JOIN suppliers s ON s.id = i.supplier_id
    WHERE i.deleted_at IS NULL ORDER BY i.name
  `).all();
  const moves = db.prepare(`
    SELECT m.*, i.name AS item_name
    FROM stock_moves m
    LEFT JOIN inventory_items i ON i.id = m.item_id
    WHERE m.deleted_at IS NULL
    ORDER BY m.id DESC LIMIT 100
  `).all();
  const expenses = db.prepare('SELECT * FROM expenses ORDER BY id DESC LIMIT 50').all();
  const wasteReasons = db.prepare('SELECT id, name FROM waste_reasons WHERE active = 1 ORDER BY id').all();
  res.json({
    items, moves, expenses,
    moveTypes: MOVE_TYPES, wasteReasons,
    categories: listCategories(),
    units: listUnits(),
  });
});

/* Server-side paged ledger for the Stock Movements page: joins item name/unit, the
   staff who posted it and the booking reference (order / GRN), with search, type and
   date filters — mirrors the /api/audit-logs envelope. */
const MOVE_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const moveDay = (raw, fallback) => { const s = String(raw || '').slice(0, 10); return MOVE_DATE_RE.test(s) ? s : fallback; };
const clampInt = (raw, min, max, fallback) => { const n = Math.round(Number(raw)); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback; };

inventoryRouter.get('/api/stock-moves', (req, res) => {
  const to = moveDay(req.query.to, ymdLocal());
  const from = moveDay(req.query.from, ymdLocal(new Date(Date.now() - 29 * 86400000)));
  const type = String(req.query.type || '').trim();
  if (type && !MOVE_TYPES.includes(type)) return res.status(400).json({ error: 'မမှန်သော လှုပ်ရှားမှု အမျိုးအစား' });
  const q = String(req.query.q || '').trim().slice(0, 60);
  const limit = clampInt(req.query.limit, 1, 200, 25);
  const offset = clampInt(req.query.offset, 0, 1000000, 0);

  const joins = `
    LEFT JOIN inventory_items i ON i.id = m.item_id
    LEFT JOIN staff s ON s.id = m.staff_id
    LEFT JOIN orders o ON m.ref_type = 'order' AND o.id = m.ref_id
    LEFT JOIN goods_receipts g ON m.ref_type = 'grn' AND g.id = m.ref_id
  `;
  const where = ['m.deleted_at IS NULL', 'date(m.created_at) BETWEEN ? AND ?'];
  const args = [from, to];
  if (type) { where.push('m.type = ?'); args.push(type); }
  if (q) {
    where.push(`(i.name LIKE ? OR m.note LIKE ? OR m.reason LIKE ? OR s.name LIKE ? OR o.order_no LIKE ? OR g.grn_no LIKE ?)`);
    args.push(...Array(6).fill(`%${q}%`));
  }
  const whereSql = where.join(' AND ');

  const rows = db.prepare(`
    SELECT m.id, m.item_id, m.type, m.qty, m.note, m.reason, m.created_at,
           m.balance_after, m.unit_cost, m.ref_type, m.ref_id,
           COALESCE(i.name, '—') AS item_name, COALESCE(i.unit, '') AS unit,
           s.name AS staff_name, o.order_no AS order_no, g.grn_no AS grn_no
    FROM stock_moves m ${joins}
    WHERE ${whereSql}
    ORDER BY m.id DESC LIMIT ? OFFSET ?
  `).all(...args, limit, offset);

  const total = db.prepare(`SELECT COUNT(*) AS n FROM stock_moves m ${joins} WHERE ${whereSql}`).get(...args).n;

  const types = db.prepare(`
    SELECT m.type, COUNT(*) AS n FROM stock_moves m
    WHERE m.deleted_at IS NULL AND date(m.created_at) BETWEEN ? AND ?
    GROUP BY m.type ORDER BY n DESC
  `).all(from, to);

  res.json({ from, to, rows, total: Number(total) || 0, types, limit, offset });
});

inventoryRouter.post('/api/inventory', (req, res) => {
  const { name, unit, reorder_level, cost } = req.body || {};
  if (!name) return res.status(400).json({ error: 'အမည် ထည့်ပါ' });
  try {
    const id = runTx(() => {
      const r = db.prepare('INSERT INTO inventory_items (name, unit, qty, reorder_level, cost, supplier_id, sku, category) VALUES (?, ?, 0, ?, ?, ?, ?, ?)')
        .run(String(name).trim(), unit || '', Number(reorder_level) || 0, Math.round(Number(cost) || 0),
          supplierRef(req.body?.supplier_id) ?? null,
          String(req.body?.sku || '').trim(),
          String(req.body?.category || '').trim());
      const itemId = Number(r.lastInsertRowid);
      const opening = roundQty(req.body.qty);
      if (opening) {
        postStockMove({ itemId, qty: opening, type: 'in', note: 'ကနဦး လက်ကျန်', refType: 'item_create', refId: itemId, staffId: req.staff?.id });
      }
      return itemId;
    });
    broadcast('inventory');
    res.json({ id });
  } catch (e) { fail(res, e); }
});

inventoryRouter.post('/api/inventory/:id/move', (req, res) => {
  const id = Number(req.params.id);
  const { type, note = '', reason = '' } = req.body || {};
  const qty = moveDelta(type, req.body?.qty);
  const item = db.prepare('SELECT name, cost FROM inventory_items WHERE id = ?').get(id);
  try {
    const result = runTx(() => postStockMove({
      itemId: id,
      qty,
      type,
      note,
      reason,
      refType: 'manual',
      staffId: req.staff?.id
    }));
    broadcast('inventory');
    logAudit({
      action: 'stock_move', itemName: item?.name || `#${id}`, qty,
      amount: Math.abs(qty) * (Number(item?.cost) || 0),
      reason: [MOVE_LABEL[type] || type, note, reason].filter(Boolean).join(' · '),
      reasonKey: RQ.STOCK_MOVE,
      reasonArgs: { type: MOVE_LABEL[type] || type, note, reason },
      staff: req.staff
    });
    res.json({ ok: true, balance: result.balance, negative: result.negative, warning: negativeWarning(result) });
  } catch (e) { fail(res, e); }
});

inventoryRouter.patch('/api/inventory/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!cur) return res.status(404).json({ error: 'မတွေ့ပါ' });
  const b = req.body || {};
  try {
    const result = runTx(() => {
      db.prepare(`UPDATE inventory_items SET name=?, unit=?, reorder_level=?, cost=?, sku=?, category=?, supplier_id=? WHERE id=?`)
        .run(
          b.name ?? cur.name,
          b.unit ?? cur.unit,
          Number(b.reorder_level ?? cur.reorder_level) || 0,
          Math.round(Number(b.cost ?? cur.cost) || 0),
          b.sku ?? cur.sku ?? '',
          b.category ?? cur.category ?? '',
          supplierRef(b.supplier_id) ?? cur.supplier_id ?? null,
          id
        );
      /* qty is never written directly: an edit becomes a signed adjust move, so
         the ledger explains every balance change. */
      if (b.qty === undefined) return null;
      const delta = roundQty(roundQty(b.qty) - roundQty(cur.qty));
      if (!delta) return null;
      return postStockMove({
        itemId: id,
        qty: delta,
        type: 'adjust',
        note: 'ပစ္စည်း အချက်အလက် ပြင်ဆင်ခြင်း',
        refType: 'inventory_edit',
        refId: id,
        staffId: req.staff?.id
      });
    });
    broadcast('inventory');
    res.json({ ok: true, balance: result?.balance ?? cur.qty, warning: result ? negativeWarning(result) : null });
  } catch (e) { fail(res, e); }
});

/* Soft delete: the item leaves every list but its history stays intact. */
function softDelete(ids) {
  return runTx(() => {
    const stmt = db.prepare("UPDATE inventory_items SET deleted_at = datetime('now','localtime') WHERE id = ? AND deleted_at IS NULL");
    let count = 0;
    for (const id of ids) count += Number(stmt.run(Number(id)).changes || 0);
    return count;
  });
}

inventoryRouter.delete('/api/inventory/:id', (req, res) => {
  try {
    softDelete([Number(req.params.id)]);
    broadcast('inventory');
    res.json({ ok: true });
  } catch (e) { fail(res, e); }
});

inventoryRouter.post('/api/inventory/bulk-delete', (req, res) => {
  const { ids } = req.body || {};
  if (!Array.isArray(ids) || !ids.length) return res.status(400).json({ error: 'ပစ္စည်းများ ရွေးပါ' });
  try {
    softDelete(ids);
    broadcast('inventory');
    res.json({ ok: true, count: ids.length });
  } catch (e) { fail(res, e); }
});

inventoryRouter.post('/api/inventory/bulk-move', (req, res) => {
  const { ids, type, qty, note = '' } = req.body || {};
  if (!Array.isArray(ids) || !ids.length || !qty) return res.status(400).json({ error: 'အချက်အလက် မပြည့်စုံပါ' });
  try {
    const delta = moveDelta(type, qty);
    const warnings = runTx(() => {
      const out = [];
      for (const id of ids) {
        const r = postStockMove({ itemId: Number(id), qty: delta, type, note, refType: 'bulk_move', staffId: req.staff?.id || 1 });
        if (r.negative) out.push(negativeWarning(r));
      }
      return out;
    });
    broadcast('inventory');
    res.json({ ok: true, count: ids.length, warnings });
  } catch (e) { fail(res, e); }
});

inventoryRouter.post('/api/inventory/bulk-import', (req, res) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || !items.length) return res.status(400).json({ error: 'တင်သွင်းမည့် ပစ္စည်း မရှိပါ' });
  try {
    const stats = runTx(() => {
      const findInv = db.prepare('SELECT id, qty FROM inventory_items WHERE name = ? COLLATE NOCASE AND deleted_at IS NULL');
      const insInv = db.prepare(`INSERT INTO inventory_items (name, unit, qty, reorder_level, cost, sku, category)
        VALUES (?, ?, 0, ?, ?, ?, ?)`);
      const updateInv = db.prepare(`UPDATE inventory_items SET unit=?, reorder_level=?, cost=?, sku=?, category=? WHERE id=?`);
      let inserted = 0;
      let updated = 0;
      let adjusted = 0;

      for (const it of items) {
        if (!it.name) continue;
        const name = String(it.name).trim();
        const unit = it.unit || 'ကီလို';
        const qty = roundQty(it.qty);
        const reorder_level = Number(it.reorder_level) || 0;
        const cost = Math.round(Number(it.cost) || 0);
        const sku = it.sku || '';
        const category = it.category || '';
        const existing = findInv.get(name);

        if (existing) {
          updateInv.run(unit, reorder_level, cost, sku, category, existing.id);
          const delta = roundQty(qty - roundQty(existing.qty));
          if (delta) {
            postStockMove({ itemId: existing.id, qty: delta, type: 'adjust',
              note: 'ဖိုင် တင်သွင်းမှ ကွာဟချက်', refType: 'import', refId: existing.id, staffId: req.staff?.id });
            adjusted++;
          }
          updated++;
        } else {
          const r = insInv.run(name, unit, reorder_level, cost, sku, category);
          const itemId = Number(r.lastInsertRowid);
          if (qty) {
            postStockMove({ itemId, qty, type: 'in', note: 'ဖိုင် တင်သွင်းမှု', refType: 'import', refId: itemId, staffId: req.staff?.id });
            adjusted++;
          }
          inserted++;
        }
      }
      return { inserted, updated, adjusted };
    });
    broadcast('inventory');
    res.json({ ok: true, ...stats, total: stats.inserted + stats.updated });
  } catch (e) { fail(res, e); }
});

/* ---------- auto reorder suggestion (Phase B) ---------- */
/* usage = what actually left the store, so sales, manual outs, waste and
   transfers all count; an order is suggested to cover `cover_days` of that
   pace on top of the item's own reorder level. */
inventoryRouter.get('/api/inventory/suggestions', (req, res) => {
  const days = Math.min(90, Math.max(3, Number(req.query.days) || 7));
  const configured = Number(getSettings().reorder_cover_days);
  const coverDays = Math.min(60, Math.max(1, configured > 0 ? configured : 7));
  const since = ymdLocal(new Date(Date.now() - (days - 1) * 86400000)) + ' 00:00:00';

  const usage = new Map(db.prepare(`
    SELECT item_id, SUM(-qty) AS used FROM stock_moves
    WHERE deleted_at IS NULL AND qty < 0 AND created_at >= ?
      AND type IN ('sale', 'out', 'waste', 'transfer')
    GROUP BY item_id
  `).all(since).map(r => [r.item_id, Number(r.used) || 0]));

  const rows = db.prepare(`
    SELECT i.id, i.name, i.unit, i.qty, i.reorder_level, i.cost, i.avg_cost,
           i.supplier_id, s.name AS supplier_name
    FROM inventory_items i LEFT JOIN suppliers s ON s.id = i.supplier_id
    WHERE i.deleted_at IS NULL ORDER BY i.name
  `).all().map(it => {
    const used = usage.get(it.id) || 0;
    const avgDaily = roundQty(used / days);
    const target = avgDaily * coverDays + Number(it.reorder_level || 0);
    const suggest = Math.max(0, Math.ceil(roundQty(target - it.qty) - 1e-9));
    const unitCost = roundQty(it.avg_cost || it.cost);
    return {
      item_id: it.id, name: it.name, unit: it.unit,
      supplier_id: it.supplier_id, supplier_name: it.supplier_name,
      qty: roundQty(it.qty), reorder_level: Number(it.reorder_level) || 0,
      used: roundQty(used), avg_daily: avgDaily, cover_days: coverDays,
      suggest_qty: suggest, unit_cost: unitCost,
      est_cost: Math.round(suggest * unitCost)
    };
  }).filter(r => r.suggest_qty > 0).sort((a, b) => b.est_cost - a.est_cost);

  res.json({ days, coverDays, rows, totalCost: rows.reduce((s, r) => s + r.est_cost, 0) });
});

/* ---------- stock count (Phase B) ---------- */
inventoryRouter.get('/api/stock-counts', (req, res) => {
  res.json(recentCounts(Math.min(100, Number(req.query.limit) || 30)));
});

inventoryRouter.get('/api/stock-counts/new', (req, res) => {
  res.json({ items: countSheet() });
});

inventoryRouter.get('/api/stock-counts/:id', (req, res) => {
  const detail = countDetail(req.params.id);
  if (!detail) return res.status(404).json({ error: 'မတွေ့ပါ' });
  res.json(detail);
});

inventoryRouter.post('/api/stock-counts', (req, res) => {
  const { items, note = '', location = '', post = true } = req.body || {};
  try {
    /* createStockCount owns its transaction (it posts adjust moves inside it). */
    const result = createStockCount({ items, note, location, post: post !== false, staffId: req.staff?.id });
    broadcast('inventory');
    logAudit({
      action: 'stock_count', itemName: `${Array.isArray(items) ? items.length : 0} ခု`,
      reason: [post !== false ? 'ရေတွက် တင်ပြီး' : 'ဒရာဖ် သိမ်း', location, note].filter(Boolean).join(' · '),
      reasonKey: RQ.STOCK_COUNT_SAVED,
      reasonArgs: { posted: post !== false, location, note },
      staff: req.staff
    });
    res.json({ ok: true, ...result });
  } catch (e) { fail(res, e); }
});
