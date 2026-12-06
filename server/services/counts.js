import { db } from '../db.js';
import { roundQty, ymdLocal, HttpError } from '../utils/helpers.js';
import { postStockMove } from './stock.js';

const EPS = 0.0005;

/* CNT-YYMMDD-001 — resets daily, no global counter to drift. */
export function nextCountNo(date = new Date()) {
  const short = ymdLocal(date).replace(/-/g, '').slice(2);
  const prefix = `CNT-${short}-`;
  const row = db.prepare('SELECT COUNT(*) AS c FROM stock_counts WHERE count_no LIKE ?').get(`${prefix}%`);
  return `${prefix}${String(row.c + 1).padStart(3, '0')}`;
}

/* What the counter sheet shows: the live balance at the moment it is opened. */
export function countSheet() {
  return db.prepare(`
    SELECT id, name, unit, COALESCE(NULLIF(TRIM(usage_unit), ''), unit) AS usage_unit,
           qty, cost, avg_cost, location
    FROM inventory_items WHERE deleted_at IS NULL ORDER BY name
  `).all().map(r => ({
    item_id: r.id,
    name: r.name,
    unit: r.usage_unit,
    system_qty: roundQty(r.qty),
    unit_cost: roundQty(r.avg_cost || r.cost),
    location: r.location
  }));
}

export function recentCounts(limit = 30) {
  return db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM stock_count_items i WHERE i.count_id = c.id) AS lines,
      (SELECT COUNT(*) FROM stock_count_items i WHERE i.count_id = c.id AND ABS(i.diff_qty) > 0.0005) AS diff_lines,
      (SELECT COALESCE(SUM(i.diff_qty * i.unit_cost), 0) FROM stock_count_items i WHERE i.count_id = c.id) AS diff_value
    FROM stock_counts c ORDER BY c.id DESC LIMIT ?
  `).all(limit);
}

export function countDetail(id) {
  const head = db.prepare('SELECT * FROM stock_counts WHERE id = ?').get(Number(id));
  if (!head) return null;
  head.items = db.prepare(`
    SELECT ci.*, i.name, COALESCE(NULLIF(TRIM(i.usage_unit), ''), i.unit) AS unit
    FROM stock_count_items ci JOIN inventory_items i ON i.id = ci.item_id
    WHERE ci.count_id = ? ORDER BY i.name
  `).all(head.id);
  head.diff_value = head.items.reduce((s, r) => s + r.diff_qty * r.unit_cost, 0);
  return head;
}

/* Save a count and (by default) post the differences as adjust moves.
   `items` = [{ item_id, counted_qty }] — an item left blank is treated as not
   counted and is skipped, never silently counted as zero. */
export function createStockCount({ items, note = '', location = '', staffId = null, post = true }) {
  if (!Array.isArray(items) || !items.length) throw new HttpError(400, 'ချိန်ညှိမည့် ပစ္စည်း ရွေးပါ');

  const seen = new Set();
  const lines = [];
  for (const raw of items.slice(0, 1000)) {
    const itemId = Number(raw?.item_id);
    if (!Number.isInteger(itemId) || seen.has(itemId)) continue;
    const counted = roundQty(raw?.counted_qty);
    const item = db.prepare(`
      SELECT id, name, unit, qty, cost, avg_cost FROM inventory_items WHERE id = ? AND deleted_at IS NULL
    `).get(itemId);
    if (!item) continue;
    seen.add(itemId);
    const system = roundQty(item.qty);
    lines.push({
      item_id: itemId,
      name: item.name,
      system_qty: system,
      counted_qty: counted,
      diff_qty: roundQty(counted - system),
      unit_cost: Math.round(Number(item.avg_cost || item.cost) || 0)
    });
  }
  if (!lines.length) throw new HttpError(400, 'ချိန်ညှိမည့် ပစ္စည်း မတွေ့ပါ');

  const countNo = nextCountNo();
  db.exec('BEGIN');
  try {
    const head = db.prepare(`
      INSERT INTO stock_counts (count_no, counted_on, status, location, note, created_by)
      VALUES (?, date('now','localtime'), ?, ?, ?, ?)
    `).run(countNo, post ? 'posted' : 'draft', String(location || ''), String(note || '').slice(0, 300), staffId ?? null);
    const countId = Number(head.lastInsertRowid);

    const insLine = db.prepare(`
      INSERT INTO stock_count_items (count_id, item_id, system_qty, counted_qty, diff_qty, unit_cost)
      VALUES (?, ?, ?, ?, ?, ?)
    `);
    for (const l of lines) {
      insLine.run(countId, l.item_id, l.system_qty, l.counted_qty, l.diff_qty, l.unit_cost);
    }

    if (post) {
      for (const l of lines) {
        if (Math.abs(l.diff_qty) < EPS) continue;
        postStockMove({
          itemId: l.item_id,
          qty: l.diff_qty,
          type: 'adjust',
          note: `စာရင်းချိန်ညှိမှု ${countNo}`,
          reason: 'stock_count',
          refType: 'count',
          refId: countId,
          unitCost: l.unit_cost,
          staffId
        });
      }
      db.prepare("UPDATE stock_counts SET posted_by = ?, posted_at = datetime('now','localtime') WHERE id = ?")
        .run(staffId ?? null, countId);
    }
    db.exec('COMMIT');

    const diffs = lines.filter(l => Math.abs(l.diff_qty) >= EPS);
    return {
      id: countId,
      count_no: countNo,
      status: post ? 'posted' : 'draft',
      lines: lines.length,
      diff_lines: diffs.length,
      diff_value: Math.round(diffs.reduce((s, l) => s + l.diff_qty * l.unit_cost, 0)),
      items: lines
    };
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}
