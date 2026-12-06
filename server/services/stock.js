import { db } from '../db.js';
import { roundQty, HttpError } from '../utils/helpers.js';

/* The only move kinds the API accepts. Legacy names are aliased below so old
   rows and old clients keep working, but nothing new can invent a type. */
export const MOVE_TYPES = ['in', 'out', 'sale', 'sale_cancel', 'waste', 'adjust', 'purchase', 'transfer'];

const TYPE_ALIASES = {
  order: 'sale',
  order_cancel: 'sale_cancel',
  sale_return: 'sale_cancel',
  void_return: 'sale_cancel',
  grn: 'purchase',
  receive: 'purchase',
  receive_stock: 'purchase',
  expired: 'waste',
  damaged: 'waste',
  loss: 'waste',
  stocktake: 'adjust',
  count: 'adjust'
};

/* Types whose magnitude always leaves the store. `qty` holds the SIGNED delta,
   so a move's sign is data, never a guess derived from its type. */
const OUTFLOW_TYPES = new Set(['out', 'sale', 'waste', 'transfer']);

export function normalizeMoveType(type) {
  const raw = String(type || '').trim().toLowerCase();
  const name = TYPE_ALIASES[raw] || raw;
  return MOVE_TYPES.includes(name) ? name : '';
}

export function requireMoveType(type) {
  const name = normalizeMoveType(type);
  if (!name) {
    throw new HttpError(400, `မမှန်ကန်သော လှုပ်ရှားမှု အမျိုးအစား: ${type || '(ဗလာ)'}`);
  }
  return name;
}

/* Turn a UI quantity (always a magnitude) into a signed delta.
   `adjust` is the escape hatch: its sign comes straight from the caller. */
export function moveDelta(type, qty) {
  const name = requireMoveType(type);
  const n = roundQty(qty);
  if (name === 'adjust') return n;
  return OUTFLOW_TYPES.has(name) ? -Math.abs(n) : Math.abs(n);
}

let savepointSeq = 0;

/* THE single write path for stock. Every code path that changes inventory qty
   goes through here: order sales, cancellations, manual in/out, waste,
   inventory edits, imports — and later purchase receipts. It updates the
   balance and appends the ledger row in one atomic step, using a savepoint so
   it can be nested inside a route's own BEGIN/COMMIT. */
export function postStockMove({
  itemId,
  qty,
  type = 'adjust',
  note = '',
  reason = '',
  refType = '',
  refId = null,
  unitCost,
  staffId = null,
  allowNegative = true
}) {
  const id = Number(itemId);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'ပစ္စည်း ရွေးပါ');

  const item = db.prepare('SELECT * FROM inventory_items WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!item) throw new HttpError(404, 'ပစ္စည်း မတွေ့ပါ သို့မဟုတ် ဖျက်ထားပါသည်');

  const delta = roundQty(qty);
  if (!delta) throw new HttpError(400, 'အရေအတွက် ထည့်ပါ');

  const kind = requireMoveType(type);
  const balance = roundQty(Number(item.qty) + delta);
  if (balance < 0 && !allowNegative) {
    throw new HttpError(400, `${item.name} လက်ကျန် မလုံလောက်ပါ (လက်ကျန် ${item.qty} ${item.unit})`);
  }

  const cost = unitCost === undefined || unitCost === null ? item.cost : unitCost;
  const sp = `sp_stock_${++savepointSeq}`;
  db.exec(`SAVEPOINT ${sp}`);
  try {
    db.prepare('UPDATE inventory_items SET qty = ROUND(qty + ?, 3) WHERE id = ?').run(delta, id);
    const r = db.prepare(`INSERT INTO stock_moves
        (item_id, type, qty, note, reason, staff_id, unit_cost, balance_after, ref_type, ref_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, kind, delta, String(note || '').slice(0, 300), String(reason || '').slice(0, 80), staffId ?? null,
        Math.round(Number(cost) || 0), balance, String(refType || ''), refId ?? null);
    db.exec(`RELEASE ${sp}`);
    return { moveId: Number(r.lastInsertRowid), balance, negative: balance < 0, item };
  } catch (e) {
    db.exec(`ROLLBACK TO ${sp}`);
    db.exec(`RELEASE ${sp}`);
    throw e;
  }
}

/* Deduct (multiplier > 0) or return (< 0) the recipe ingredients of a dish.
   Signed deltas mean a cancellation can never add the wrong way round. */
export function applyRecipe(itemId, orderId, multiplier) {
  if (!itemId || !multiplier) return;
  const lines = db.prepare(`
    SELECT r.inventory_item_id, r.qty
    FROM recipe_items r
    JOIN inventory_items i ON i.id = r.inventory_item_id AND i.deleted_at IS NULL
    WHERE r.menu_item_id = ?
  `).all(itemId);
  for (const l of lines) {
    const delta = roundQty(-l.qty * multiplier);
    if (!delta) continue;
    postStockMove({
      itemId: l.inventory_item_id,
      qty: delta,
      type: multiplier > 0 ? 'sale' : 'sale_cancel',
      note: '',
      refType: 'order',
      refId: orderId
    });
  }
}
