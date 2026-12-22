import { Router } from 'express';
import { db, getSettings, insertOrderWithNo, orderTotals, orderWithItems, tableStatus, verifyPin } from '../db.js';
import { ymdLocal, normalizeTs, naiveShopTs, roundQty, HttpError, pageParams, sendPaged } from '../utils/helpers.js';
import { broadcast } from '../services/sse.js';
import { applyRecipe } from '../services/stock.js';
import { logAudit } from '../services/audit-trail.js';
import { RQ } from '../services/audit-reasons.js';
import { getRolePermissions } from '../services/permissions.js';

export const ordersRouter = Router();

function listOpenOrders() {
  return db.prepare(`
    SELECT o.*, t.name AS table_name,
      (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.status != 'cancelled') AS item_count
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id
    WHERE o.status = 'open' ORDER BY o.opened_at
  `).all();
}

ordersRouter.get('/api/orders', (req, res) => {
  const { status, date } = req.query;
  if (status === 'open' || !status) return res.json(listOpenOrders());
  const { limit, offset } = pageParams(req, { limit: 300, max: 500 });
  let where = 'o.status = ?';
  const args = [status];
  if (date) { where += ' AND date(o.opened_at) = ?'; args.push(date); }
  const total = db.prepare(`SELECT COUNT(*) AS c FROM orders o WHERE ${where}`).get(...args).c;
  const rows = db.prepare(`
    SELECT o.*, t.name AS table_name FROM orders o LEFT JOIN tables t ON t.id=o.table_id
    WHERE ${where} ORDER BY o.id DESC LIMIT ? OFFSET ?
  `).all(...args, limit, offset);
  sendPaged(res, rows, total);
});

ordersRouter.get('/api/orders/history', (req, res) => {
  const { limit, offset } = pageParams(req, { limit: 200, max: 500 });
  const from = req.query.from || ymdLocal();
  const to = req.query.to || from;
  const status = req.query.status === 'void' ? 'void' : req.query.status === 'all' ? null : 'paid';
  const q = String(req.query.q || '').trim();
  const where = ['date(o.closed_at) BETWEEN ? AND ?'];
  const args = [from, to];
  if (status) { where.push('o.status = ?'); args.push(status); }
  if (q) {
    where.push('(o.order_no LIKE ? OR t.name LIKE ? OR o.customer_name LIKE ? OR o.customer_phone LIKE ?)');
    args.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
  }
  const clause = where.join(' AND ');
  const total = db.prepare(`
    SELECT COUNT(*) AS c FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE ${clause}
  `).get(...args).c;
  const rows = db.prepare(`
    SELECT o.id, o.order_no, o.type, o.status, o.total, o.subtotal, o.discount, o.guests,
           o.opened_at, o.closed_at, o.customer_name, t.name AS table_name,
           (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.status != 'cancelled') AS item_count
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id
    WHERE ${clause}
    ORDER BY o.closed_at DESC, o.id DESC LIMIT ? OFFSET ?
  `).all(...args, limit, offset);
  sendPaged(res, rows, total);
});

ordersRouter.get('/api/orders/:id', (req, res) => {
  const o = orderWithItems(Number(req.params.id));
  if (!o) return res.status(404).json({ error: 'မတွေ့ပါ' });
  res.json(o);
});

ordersRouter.post('/api/orders', (req, res) => {
  const { type = 'dine_in', tableId = null, guests = 1, customerId = null, note = '' } = req.body || {};
  if (type === 'dine_in' && tableId) {
    const existing = db.prepare("SELECT id FROM orders WHERE table_id = ? AND status = 'open'").get(Number(tableId));
    if (existing) return res.json({ id: existing.id, existing: true });
  }
  const { result: r } = insertOrderWithNo(no => db.prepare(`INSERT INTO orders (order_no, table_id, type, guests, staff_id, customer_id, note)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(no, tableId ? Number(tableId) : null, type, Number(guests) || 1, req.staff.id, customerId ? Number(customerId) : null, note));
  broadcast('orders');
  res.json({ id: r.lastInsertRowid });
});

ordersRouter.patch('/api/orders/:id', (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(id);
  if (!order) return res.status(404).json({ error: 'မတွေ့ပါ' });
  if (order.status !== 'open') return res.status(400).json({ error: 'Order မဖွင့်ထားပါ' });
  const body = req.body || {};
  const { note, guests, customerId } = body;
  const hasCustomer = Object.prototype.hasOwnProperty.call(body, 'customerId');
  if (hasCustomer) {
    db.prepare('UPDATE orders SET note = COALESCE(?, note), guests = COALESCE(?, guests), customer_id = ? WHERE id = ?')
      .run(note ?? null, guests ?? null, customerId ? Number(customerId) : null, id);
  } else {
    db.prepare('UPDATE orders SET note = COALESCE(?, note), guests = COALESCE(?, guests) WHERE id = ?')
      .run(note ?? null, guests ?? null, id);
  }
  broadcast('orders', { id });
  res.json({ ok: true });
});

const MAX_LINE_QTY = 999;
const MAX_LINE_PRICE = 10000000; // 10 million MMK per unit is already absurd for a dish

/* A line's price belongs to the menu row, not to whoever called the API.
   Callers may still send a price (older tablet builds did); it is ignored,
   the menu price is stored, and the mismatch is written to the audit log.
   The one legitimate exception is a line with no itemId: a manual entry,
   which is bounded instead of trusted. */
function orderLine(body) {
  const b = body || {};
  const qty = Math.round(Number(b.qty));
  if (!Number.isFinite(qty) || qty < 1 || qty > MAX_LINE_QTY) {
    throw new HttpError(400, `အရေအတွက် ၁ မှ ${MAX_LINE_QTY} အတွင်း ဖြစ်ရမည်`);
  }
  const note = String(b.note || '').slice(0, 300);
  const modifiers = (Array.isArray(b.modifiers) ? b.modifiers : []).slice(0, 20)
    .map(m => ({ name: String(m?.name || '').trim().slice(0, 100), price: Math.round(Number(m?.price) || 0) }))
    .filter(m => m.name && Number.isFinite(m.price) && m.price >= 0 && m.price <= MAX_LINE_PRICE);

  if (b.itemId != null && b.itemId !== '') {
    const item = db.prepare('SELECT * FROM menu_items WHERE id = ?').get(Number(b.itemId));
    if (!item) throw new HttpError(400, 'ဟင်းပွဲ မတွေ့ပါ');
    if (!item.available) throw new HttpError(400, 'ဒီဟင်းပွဲကို ပိတ်ထားပါသည်');
    const sent = b.price == null ? null : Math.round(Number(b.price));
    return { item, name: item.name, price: item.price, qty, note, modifiers, sentPrice: Number.isFinite(sent) ? sent : null };
  }

  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) throw new HttpError(400, 'ဟင်း အမည် ထည့်ပါ');
  const price = Math.round(Number(b.price));
  if (!Number.isFinite(price) || price < 0 || price > MAX_LINE_PRICE) throw new HttpError(400, 'ဈေးနှုန်း မမှန်ပါ');
  return { item: null, name, price, qty, note, modifiers, sentPrice: price };
}

/* A till tap is a quantity, not a new line: the same dish tapped twice folds into one
   row with qty 2 (တူတာပေါင်း၊ ကွာတာခွဲ). The key mirrors the offline draft merge in
   client/src/offline.js so an online bill and a synced offline bill look identical.
   Only untouched lines merge — never a line the kitchen has taken, or one whose stock
   already moved, and a different note/price/add-on set stays its own row. */
function addOrderItemTx(orderId, line) {
  const incomingMods = line.modifiers.map(m => `${m.name}#${m.price}`).sort().join('|');
  const candidates = db.prepare(`
    SELECT oi.*, IFNULL((SELECT group_concat(m.name || '#' || m.price, '|')
      FROM order_item_modifiers m WHERE m.order_item_id = oi.id), '') AS mods_key
    FROM order_items oi
    WHERE oi.order_id = ? AND oi.item_id IS ?
      AND oi.name = ? AND oi.price = ? AND IFNULL(oi.note, '') = ?
      AND oi.status = 'new' AND oi.stock_deducted = 0
    ORDER BY oi.id DESC
  `).all(orderId, line.item?.id ?? null, line.name, line.price, line.note);
  const norm = s => (s ? s.split('|').sort().join('|') : '');
  const existing = candidates.find(r => norm(r.mods_key) === incomingMods);
  if (existing) {
    const qty = existing.qty + line.qty;
    if (qty > MAX_LINE_QTY) throw new HttpError(400, `အရေအတွက် ၁ မှ ${MAX_LINE_QTY} အတွင်း ဖြစ်ရမည်`);
    db.prepare('UPDATE order_items SET qty = ? WHERE id = ?').run(qty, existing.id);
    return { id: existing.id, qty, merged: true };
  }
  const r = db.prepare('INSERT INTO order_items (order_id, item_id, name, price, qty, note) VALUES (?, ?, ?, ?, ?, ?)')
    .run(orderId, line.item?.id ?? null, line.name, line.price, line.qty, line.note);
  const oiId = r.lastInsertRowid;
  const insMod = db.prepare('INSERT INTO order_item_modifiers (order_item_id, name, price) VALUES (?, ?, ?)');
  for (const m of line.modifiers) insMod.run(oiId, m.name, m.price);
  return { id: oiId, qty: line.qty, merged: false };
}

ordersRouter.post('/api/orders/:id/items', (req, res) => {
  const orderId = Number(req.params.id);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
  if (!order || order.status !== 'open') return res.status(400).json({ error: 'Order မဖွင့်ထားပါ' });
  let line;
  try {
    line = orderLine(req.body);
  } catch (e) {
    return res.status(e.status || 400).json({ error: e.message });
  }
  const adjusted = line.item != null && line.sentPrice != null && line.sentPrice !== line.price;
  db.exec('BEGIN');
  try {
    const added = addOrderItemTx(orderId, line);
    if (adjusted) {
      logAudit({
        action: 'price_override',
        orderId,
        orderNo: order.order_no,
        itemName: line.name,
        qty: added.qty,
        amount: line.sentPrice,
        reason: `ပို့လာသည့် ဈေး ${line.sentPrice} → သိမ်းသည့် ဈေး ${line.price}`,
        reasonKey: RQ.PRICE_OVERRIDDEN, reasonArgs: { from: line.sentPrice, to: line.price },
        staff: req.staff
      });
    }
    const { subtotal } = orderTotals(orderId);
    db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, subtotal, orderId);
    db.exec('COMMIT');
    broadcast('orders', { id: orderId });
    res.json({ id: added.id, price: line.price, qty: added.qty, adjusted, merged: added.merged });
  } catch (e) {
    db.exec('ROLLBACK');
    res.status(e.status || 500).json({ error: e.status ? e.message : 'ဟင်း ထည့်သွင်းမှု မအောင်မြင်ပါ: ' + e.message });
  }
});

ordersRouter.patch('/api/order-items/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM order_items WHERE id = ?').get(id);
  if (!cur) return res.status(404).json({ error: 'မတွေ့ပါ' });
  const order = db.prepare(`SELECT o.status, o.order_no, t.name AS table_name
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE o.id = ?`).get(cur.order_id);
  if (!order) return res.status(404).json({ error: 'မတွေ့ပါ' });
  const { qty, note, status, reason } = req.body || {};
  const VALID_ITEM_STATUS = new Set(['new', 'cooking', 'served', 'cancelled']);
  if (status !== undefined && status !== null && !VALID_ITEM_STATUS.has(status)) {
    return res.status(400).json({ error: 'ဟင်း အခြေအနေ မမှန်ပါ' });
  }
  const statusOnly = status && qty == null && note == null;
  if (!statusOnly && order.status !== 'open') return res.status(400).json({ error: 'Order မဖွင့်ထားပါ' });
  if (status === 'cancelled') {
    if (order.status !== 'open') return res.status(400).json({ error: 'Order မဖွင့်ထားပါ' });
    if (cur.status === 'cancelled') return res.json({ ok: true });
    const why = String(reason || '').trim();
    if (!why) return res.status(400).json({ error: 'ပယ်ဖျက်ရသည့် အကြောင်းပြချက် ထည့်ပါ' });
    db.exec('BEGIN');
    try {
      if (cur.stock_deducted) applyRecipe(cur.item_id, cur.order_id, -cur.qty);
      db.prepare(`UPDATE order_items SET status='cancelled', cancel_reason=?, cancelled_by=?, cancelled_at=datetime('now','localtime'), stock_deducted=0 WHERE id=?`)
        .run(why.slice(0, 300), req.staff?.id ?? null, id);
      logAudit({
        action: 'item_cancel',
        orderId: cur.order_id,
        orderNo: order.order_no,
        tableName: order.table_name || '',
        itemName: cur.name,
        qty: cur.qty,
        amount: Math.round(cur.price * cur.qty),
        reason: why,
        staff: req.staff
      });
      const { subtotal } = orderTotals(cur.order_id);
      db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, subtotal, cur.order_id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      return res.status(500).json({ error: e.message });
    }
    broadcast('orders', { id: cur.order_id });
    broadcast('kitchen');
    broadcast('inventory');
    return res.json({ ok: true });
  }
  const newQty = qty != null ? Math.round(Number(qty)) : cur.qty;
  if (!(newQty > 0) || newQty > MAX_LINE_QTY) return res.status(400).json({ error: 'အရေအတွက် မမှန်ပါ' });
  db.exec('BEGIN');
  try {
    if (cur.stock_deducted && newQty !== cur.qty) applyRecipe(cur.item_id, cur.order_id, newQty - cur.qty);
    if ((cur.status === 'cooking' || cur.status === 'served') && newQty < cur.qty) {
      const diff = cur.qty - newQty;
      /* A reason typed by the staff is data, not a label: only the system fallback is keyed. */
      const typed = String(reason || note || '').trim();
      logAudit({
        action: 'qty_reduce',
        orderId: cur.order_id,
        orderNo: order.order_no,
        tableName: order.table_name || '',
        itemName: cur.name,
        qty: diff,
        amount: Math.round(cur.price * diff),
        reason: typed || 'အရေအတွက် လျှော့ချခြင်း',
        ...(typed ? {} : { reasonKey: RQ.QTY_REDUCED }),
        staff: req.staff
      });
    }
    db.prepare('UPDATE order_items SET qty = COALESCE(?, qty), note = COALESCE(?, note), status = COALESCE(?, status) WHERE id = ?')
      .run(qty != null ? newQty : null, note ?? null, status ?? null, id);
    /* A paid bill's figure is final: the kitchen marking a ticket done (or any other
       status-only touch) must not rewrite the day's sales down to the item subtotal. */
    if (order.status === 'open') {
      const { subtotal } = orderTotals(cur.order_id);
      db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, subtotal, cur.order_id);
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(e.status || 500).json({ error: e.message });
  }
  broadcast('orders', { id: cur.order_id });
  res.json({ ok: true });
});

ordersRouter.delete('/api/order-items/:id', (req, res) => {
  const id = Number(req.params.id);
  const cur = db.prepare('SELECT * FROM order_items WHERE id = ?').get(id);
  if (!cur) return res.json({ ok: true });
  const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(cur.order_id);
  if (!order || order.status !== 'open') return res.status(400).json({ error: 'Order မဖွင့်ထားပါ' });
  if (cur.status === 'cooking' || cur.status === 'served') {
    return res.status(400).json({ error: 'မီးဖိုပို့ပြီး ဟင်းကို အကြောင်းပြချက်ဖြင့် ပယ်ဖျက်ပါ' });
  }
  db.exec('BEGIN');
  try {
    if (cur.stock_deducted) applyRecipe(cur.item_id, cur.order_id, -cur.qty);
    db.prepare('DELETE FROM order_items WHERE id = ?').run(id);
    const { subtotal } = orderTotals(cur.order_id);
    db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, subtotal, cur.order_id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(e.status || 500).json({ error: e.message });
  }
  broadcast('orders', { id: cur.order_id });
  res.json({ ok: true });
});

ordersRouter.post('/api/orders/:id/split', (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order || order.status !== 'open') return res.status(400).json({ error: 'Order မဖွင့်ထားပါ' });
  /* itemIds moves whole rows (older clients, probes); items [{id, qty}] may carve a
     quantity out of an untouched new line so a merged "3×" row can still be split 1+2. */
  const parts = (Array.isArray(req.body.items) && req.body.items.length
    ? req.body.items.map(x => ({ id: Number(x?.id), qty: x?.qty == null ? null : Math.round(Number(x.qty)) }))
    : (req.body.itemIds || []).map(Number).map(itemId => ({ id: itemId, qty: null })));
  const all = db.prepare("SELECT * FROM order_items WHERE order_id = ? AND status != 'cancelled'").all(id);
  const fullMove = [];
  const partial = [];
  for (const p of parts) {
    const row = all.find(it => it.id === p.id);
    if (!row) return res.status(400).json({ error: 'ခွဲမည့် ဟင်း ရွေးပါ' });
    if (p.qty == null || p.qty >= row.qty) { fullMove.push(row); continue; }
    if (p.qty < 1) return res.status(400).json({ error: 'ခွဲမည့် အရေအတွက် မမှန်ပါ' });
    if (row.status !== 'new' || row.stock_deducted) return res.status(400).json({ error: 'မီးဖိုပို့ပြီး ဟင်းကို တစ်ဝက်စီ ခွဲလို့ မရပါ' });
    const modCount = db.prepare('SELECT COUNT(*) AS c FROM order_item_modifiers WHERE order_item_id = ?').get(row.id).c;
    if (modCount > 0) return res.status(400).json({ error: 'အပို ရွေးချယ်မှုပါသော ဟင်းကို တစ်ဝက်စီ ခွဲလို့ မရပါ' });
    partial.push({ row, qty: p.qty });
  }
  if (!fullMove.length && !partial.length) return res.status(400).json({ error: 'ခွဲမည့် ဟင်း ရွေးပါ' });
  if (fullMove.length === all.length && !partial.length) return res.status(400).json({ error: 'အနည်းဆုံး တစ်ခု မူလဘီလ်တွင် ချန်ထားပါ' });
  db.exec('BEGIN');
  try {
    const { result: r } = insertOrderWithNo(no => db.prepare(`INSERT INTO orders (order_no, table_id, type, guests, staff_id, customer_id, note)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(no, order.table_id, order.type, 1, req.staff.id, order.customer_id, order.note ? `${order.note} (split)` : ''));
    const newId = r.lastInsertRowid;
    const upd = db.prepare('UPDATE order_items SET order_id = ? WHERE id = ?');
    for (const it of fullMove) upd.run(newId, it.id);
    for (const { row, qty } of partial) {
      db.prepare(`INSERT INTO order_items (order_id, item_id, name, price, qty, note, status, sent_at, stock_deducted, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(newId, row.item_id, row.name, row.price, qty, row.note, row.status, row.sent_at, row.stock_deducted, row.created_at);
      db.prepare('UPDATE order_items SET qty = qty - ? WHERE id = ?').run(qty, row.id);
    }
    for (const oid of [id, newId]) {
      const { subtotal } = orderTotals(oid);
      db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, subtotal, oid);
    }
    const created = db.prepare('SELECT order_no FROM orders WHERE id = ?').get(newId);
    db.exec('COMMIT');
    broadcast('orders', { id });
    broadcast('tables');
    res.json({ id: newId, order_no: created.order_no });
  } catch (e) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'ဘီလ်ခွဲ မအောင်မြင်ပါ: ' + e.message });
  }
});

ordersRouter.post('/api/orders/:id/move', (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order || order.status !== 'open') return res.status(400).json({ error: 'Order မဖွင့်ထားပါ' });
  const table = db.prepare('SELECT * FROM tables WHERE id = ?').get(Number(req.body.tableId));
  if (!table) return res.status(400).json({ error: 'စားပွဲ မတွေ့ပါ' });
  if (table.id === order.table_id) return res.json({ ok: true, table_id: table.id });
  const conflict = db.prepare("SELECT id FROM orders WHERE table_id = ? AND status = 'open' AND id <> ?").get(table.id, id);
  if (conflict) return res.status(400).json({ error: 'ရွေးထားသော စားပွဲတွင် အော်ဒါ ရှိနေပါသည်' });
  db.prepare("UPDATE orders SET table_id = ?, type = 'dine_in' WHERE id = ?").run(table.id, id);
  broadcast('orders', { id });
  broadcast('tables');
  res.json({ ok: true, table_id: table.id });
});

ordersRouter.post('/api/orders/:id/merge', (req, res) => {
  const id = Number(req.params.id);
  const intoId = Number(req.body.intoId);
  if (!intoId || intoId === id) return res.status(400).json({ error: 'ပေါင်းမည့် ဘီလ် ရွေးပါ' });
  const source = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  const target = db.prepare('SELECT * FROM orders WHERE id = ?').get(intoId);
  if (!source || !target) return res.status(404).json({ error: 'မတွေ့ပါ' });
  if (source.status !== 'open' || target.status !== 'open') return res.status(400).json({ error: 'ဖွင့်ထားသော ဘီလ်များကိုသာ ပေါင်းနိုင်ပါသည်' });
  db.exec('BEGIN');
  try {
    db.prepare('UPDATE order_items SET order_id = ? WHERE order_id = ?').run(intoId, id);
    db.prepare('UPDATE orders SET customer_id = COALESCE(customer_id, ?), guests = guests + ? WHERE id = ?')
      .run(source.customer_id, source.guests, intoId);
    const { subtotal } = orderTotals(intoId);
    db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, subtotal, intoId);
    db.prepare("UPDATE orders SET status='void', subtotal=0, total=0, note=TRIM(COALESCE(note,'') || ?), closed_at=datetime('now','localtime') WHERE id=?")
      .run(` (merged → #${target.order_no})`, id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'ဘီလ်ပေါင်း မအောင်မြင်ပါ: ' + e.message });
  }
  broadcast('orders', { id: intoId });
  broadcast('tables');
  res.json({ ok: true, id: intoId, order_no: target.order_no });
});

function recipeShortages(rows) {
  const need = new Map();
  for (const it of rows) {
    if (!it.item_id) continue;
    for (const l of db.prepare('SELECT * FROM recipe_items WHERE menu_item_id = ?').all(it.item_id)) {
      need.set(l.inventory_item_id, (need.get(l.inventory_item_id) || 0) + l.qty * it.qty);
    }
  }
  const warnings = [];
  for (const [invId, qty] of need) {
    const inv = db.prepare('SELECT name, qty, unit FROM inventory_items WHERE id = ?').get(invId);
    if (inv && inv.qty - qty < 0) {
      warnings.push(`${inv.name} လက်ကျန် မလုံလောက်ပါ (${inv.qty} ${inv.unit})`);
    }
  }
  return warnings;
}

function sendNewItemsToKitchen(orderId) {
  const rows = db.prepare("SELECT * FROM order_items WHERE order_id = ? AND status = 'new' AND stock_deducted = 0").all(orderId);
  const warnings = recipeShortages(rows);
  db.exec('BEGIN');
  try {
    for (const it of rows) {
      applyRecipe(it.item_id, orderId, it.qty);
      db.prepare('UPDATE order_items SET stock_deducted = 1 WHERE id = ?').run(it.id);
    }
    db.prepare("UPDATE order_items SET status = 'cooking', sent_at = datetime('now','localtime') WHERE order_id = ? AND status = 'new'").run(orderId);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  return warnings;
}

ordersRouter.post('/api/orders/:id/send-kitchen', (req, res) => {
  const id = Number(req.params.id);
  let warnings;
  try {
    warnings = sendNewItemsToKitchen(id);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
  broadcast('kitchen');
  broadcast('orders', { id });
  broadcast('inventory');
  res.json({ ok: true, warnings });
});

ordersRouter.post('/api/orders/:id/confirm', (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order) return res.status(404).json({ error: 'မတွေ့ပါ' });
  if (order.status !== 'open') return res.status(400).json({ error: 'ဤအော်ဒါကို အတည်ပြု၍ မရနိုင်ပါ' });
  let warnings = [];
  let sent = false;
  try {
    const hasNew = db.prepare("SELECT 1 FROM order_items WHERE order_id = ? AND status = 'new' LIMIT 1").get(id);
    if (hasNew) {
      warnings = sendNewItemsToKitchen(id);
      sent = true;
    }
    if (!order.confirmed_at) {
      db.prepare("UPDATE orders SET confirmed_at = datetime('now','localtime') WHERE id = ?").run(id);
    }
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
  broadcast('orders', { id });
  broadcast('tables');
  if (sent) {
    broadcast('kitchen');
    broadcast('inventory');
  }
  res.json({ ok: true, warnings });
});

// HttpError imported from helpers.js

/* A discount is money out of the till, so the store sets a ceiling for ordinary
   staff. Above it an owner has to approve with their own PIN, and the approval
   is written to the audit trail. Returns the approving owner's name, or null.
   Caller must pass the request's ownerPin; it is never stored. */
function discountCeiling(settings, subtotal) {
  const pct = Math.min(100, Math.max(0, Number(settings.max_discount_pct ?? 10)));
  return { pct, cap: Math.round(subtotal * pct / 100) };
}

function approveDiscount({ orderId, discount, settings, staff, ownerPin }) {
  const { subtotal } = orderTotals(orderId);
  const want = Math.max(0, Math.round(Number(discount) || 0));
  const { pct, cap } = discountCeiling(settings, subtotal);
  if (want <= cap || staff?.role === 'owner') return { pct, cap, approvedBy: null };
  const pin = String(ownerPin || '').trim();
  const owners = db.prepare("SELECT * FROM staff WHERE role = 'owner' AND active = 1").all();
  const owner = pin ? owners.find(o => verifyPin(pin, o.pin)) : null;
  if (!owner) {
    throw new HttpError(403, `လျှော့ငွေ ${pct}% (${cap} ကျပ်) ထက် ကျော်ရင် ဆိုင်ရှင် PIN လိုပါသည်`);
  }
  return { pct, cap, approvedBy: owner.name };
}

/* Any discount leaves a paper trail; one that needed an owner PIN says so. */
function logDiscount({ order, result, approval, staff }) {
  if (!result.discount || result.discount <= 0) return;
  const pct = result.subtotal > 0 ? Math.round(result.discount / result.subtotal * 1000) / 10 : 0;
  logAudit({
    action: approval?.approvedBy ? 'discount_override' : 'discount',
    orderId: order.id,
    orderNo: order.order_no,
    tableName: order.table_name || '',
    itemName: '',
    qty: 0,
    amount: result.discount,
    reason: `${pct}% လျှော့${approval?.approvedBy ? ` · ${approval.approvedBy} (ဆိုင်ရှင်) အတည်ပြု` : ''}`,
    reasonKey: RQ.DISCOUNT_APPLIED,
    reasonArgs: { pct, approver: approval?.approvedBy || '' },
    staff
  });
}

/* Changing a bill that already holds money is owner business (နေ့စဉ် အရောင်းစာရင်း module):
   the owner always may, a role granted sales.edit/sales.delete may, and anyone else
   only with an owner PIN keyed at confirm time — which is then named in the audit row.
   The PIN is never stored. */
function billAuthority({ staff, ownerPin, action }) {
  if (staff?.role === 'owner') return { approvedBy: null };
  const perms = getRolePermissions();
  if (perms[staff?.role]?.sales?.[action]) return { approvedBy: null };
  const pin = String(ownerPin || '').trim();
  const owners = db.prepare("SELECT * FROM staff WHERE role = 'owner' AND active = 1").all();
  const owner = pin ? owners.find(o => verifyPin(pin, o.pin)) : null;
  if (!owner) {
    throw new HttpError(403, `ငွေရှင်းပြီး ဘီလ်ကို ${action === 'delete' ? 'ပယ်ဖျက်' : 'ပြင်'}ရန် ဆိုင်ရှင် ခွင့်ပြုချက် (သို့) ဆိုင်ရှင် PIN လိုပါသည်`);
  }
  return { approvedBy: owner.name };
}

/* Caller must wrap this in a transaction. */
function payOrderTx(order, { discount = 0, customerId = null, promotionId = null, payments = [], pointsUsed = 0, staffId = null, paidAt = null, closeKitchen = true } = {}) {
  if (!order || order.status !== 'open') throw new HttpError(400, 'Order မဖွင့်ထားပါ');
  if (payments.some(p => Math.round(Number(p.amount) || 0) < 0)) throw new HttpError(400, 'ငွေပမာဏ မမှန်ပါ');

  const settings = getSettings();
  const { subtotal } = orderTotals(order.id);
  /* Nothing sold = nothing to settle. The UI already disables the pay button on an
     empty bill, but an API call (or a stale tablet) could still pay one — storing a
     bogus change_amount and polluting the ledgers. Cancelled-only bills hit this too. */
  if (subtotal <= 0) throw new HttpError(400, 'ဘီလ်တွင် အရောင်း မရှိပါ — ငွေရှင်းမီ ဟင်း ထည့်ပါ');
  const disc = Math.min(Math.max(0, Math.round(Number(discount) || 0)), subtotal);
  const taxRate = Number(settings.tax_rate || 0);
  const serviceRate = Number(settings.service_rate || 0);
  const taxable = subtotal - disc;
  const tax = Math.round(taxable * taxRate / 100);
  const service = Math.round(taxable * serviceRate / 100);
  const baseTotal = taxable + tax + service;

  const custId = customerId ? Number(customerId) : order.customer_id;
  const pointValue = Math.max(0, Math.round(Number(settings.point_value ?? 1)));
  let usedPoints = 0;
  let pointsAmount = 0;
  const requestedPoints = Math.max(0, Math.round(Number(pointsUsed) || 0));
  if (requestedPoints > 0) {
    if (!custId) throw new HttpError(400, 'အမှတ်သုံးရန် အဖွဲ့ဝင် ရွေးပါ');
    if (pointValue <= 0) throw new HttpError(400, 'အမှတ် လဲလှယ်နှုန်း သတ်မှတ်ထားခြင်း မရှိပါ');
    const cust = db.prepare('SELECT points FROM customers WHERE id = ?').get(custId);
    if (!cust) throw new HttpError(400, 'အဖွဲ့ဝင် မတွေ့ပါ');
    if (requestedPoints > cust.points) throw new HttpError(400, 'အမှတ် မလုံလောက်ပါ');
    usedPoints = Math.min(requestedPoints, Math.floor(baseTotal / pointValue));
    pointsAmount = usedPoints * pointValue;
  }
  const total = baseTotal - pointsAmount;

  const paid = payments.reduce((s, p) => s + Math.round(Number(p.amount) || 0), 0);
  if (paid < total) throw new HttpError(400, `ငွေမလုံလောက်ပါ (လိုသေးသည် ${total - paid} ကျပ်)`);
  const change = paid - total;
  const handedRows = payments.map(p => ({
    method: String(p.method || 'cash'),
    ref: String(p.ref || '').slice(0, 100),
    tendered: Math.max(0, Math.round(Number(p.amount) || 0))
  }));

  /* Separate what the guest handed over from what the bill owes:
     - a QR/card/bank row is applied first, at exactly the amount the guest is being
       charged — no refund path exists for those methods, so over-tendering is rejected;
     - cash fills the rest and any excess becomes change (physically returnable);
     - credit is applied last, only against what's still outstanding.
     Each row keeps "amount" = applied (real revenue) and "tendered" = handed over.
     Previously the guest's change could be stored against a non-cash row, inflating
     every ledger with a phantom refund the drawer never made. */
  const nonCash = handedRows.filter(r => r.method !== 'cash' && r.method !== 'credit');
  const cash = handedRows.filter(r => r.method === 'cash');
  const credit = handedRows.filter(r => r.method === 'credit');
  const applied = [];
  let remaining = total;
  for (const row of nonCash) {
    const amount = Math.min(row.tendered, remaining);
    if (row.tendered > amount) {
      throw new HttpError(400, `${row.method} ငွေရှင်းမှုမှာ ${row.tendered - amount} ကျပ် ပိုနေပါသည် — ပြန်အမ်းငွေကို ငွေသားဖြင့်သာ ပြန်အမ်းနိုင်ပါသည်`);
    }
    remaining -= amount;
    if (amount > 0) applied.push({ ...row, amount });
  }
  for (const row of cash) {
    const amount = Math.min(row.tendered, remaining);
    remaining -= amount;
    if (amount > 0) applied.push({ ...row, amount });
  }
  const creditTendered = credit.reduce((s, r) => s + r.tendered, 0);
  if (creditTendered > remaining) throw new HttpError(400, `အကြွေးပမာဏ မမှန်ပါ (ကျန်ငွေ ${remaining} ကျပ် သာ ဖွင့်နိုင်သည်)`);
  for (const row of credit) {
    const amount = Math.min(row.tendered, remaining);
    remaining -= amount;
    if (amount > 0) applied.push({ ...row, amount });
  }
  const creditAmount = applied.filter(r => r.method === 'credit').reduce((s, r) => s + r.amount, 0);
  if (creditAmount > 0 && !custId) throw new HttpError(400, 'အကြွေးအတွက် အဖွဲ့ဝင် ရွေးချယ်ပါ');

  const insPay = db.prepare(`INSERT INTO payments (order_id, method, amount, tendered, ref, staff_id, paid_at)
    VALUES (?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now','localtime')))`);
  for (const p of applied) {
    insPay.run(order.id, p.method, p.amount, p.tendered, p.ref, staffId, paidAt);
  }
  db.prepare(`UPDATE orders SET status='paid', subtotal=?, discount=?, tax=?, service=?, total=?, change_amount=?, customer_id=COALESCE(?, customer_id), promotion_id=?, points_used=?, points_amount=?, closed_at=COALESCE(?, datetime('now','localtime')) WHERE id=?`)
    .run(subtotal, disc, tax, service, total, change, customerId ? Number(customerId) : null, promotionId ? Number(promotionId) : null, usedPoints, pointsAmount, paidAt, order.id);
  /* A closed dine-in bill means the food is done; leftover "cooking" rows would sit on the
     kitchen display for ever. Takeaway/delivery can be paid up front, so they stay visible
     until the kitchen marks them served. */
  if (closeKitchen && order.type === 'dine_in') {
    db.prepare("UPDATE order_items SET status = 'served' WHERE order_id = ? AND status = 'cooking'").run(order.id);
  }
  if (creditAmount > 0) {
    db.prepare('INSERT INTO credits (customer_id, order_id, amount, note) VALUES (?, ?, ?, ?)')
      .run(custId, order.id, creditAmount, `Order ${order.order_no}`);
  }
  const ptsPer1000 = Number(settings.points_per_1000 || 0);
  if (custId) {
    const earned = ptsPer1000 > 0 ? Math.floor(total / 1000) * ptsPer1000 : 0;
    if (earned || usedPoints) {
      db.prepare('UPDATE customers SET points = points - ? + ? WHERE id = ?').run(usedPoints, earned, custId);
    }
  }
  return { subtotal, discount: disc, tax, service, total, change, pointsUsed: usedPoints, pointsAmount, creditAmount };
}

ordersRouter.post('/api/orders/:id/pay', (req, res) => {
  const id = Number(req.params.id);
  const body = req.body || {};
  const order = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  if (!order || order.status !== 'open') return res.status(400).json({ error: 'Order မဖွင့်ထားပါ' });
  if (!db.prepare('SELECT id FROM shifts WHERE closed_at IS NULL LIMIT 1').get()) {
    return res.status(400).json({ error: 'ဆိုင်မဖွင့်ရသေးပါ — ငွေရှင်းမီ ဆိုင်ဖွင့်ပါ' });
  }
  const payments = Array.isArray(body.payments) ? body.payments : [];
  if (!payments.length) return res.status(400).json({ error: 'ငွေပေးချေမှု အနည်းဆုံး တစ်ကြိမ် ထည့်ပါ' });
  const settings = getSettings();
  let approval;
  db.exec('BEGIN');
  try {
    approval = approveDiscount({
      orderId: id, discount: body.discount, settings, staff: req.staff, ownerPin: body.ownerPin
    });
    const result = payOrderTx(order, {
      discount: body.discount,
      customerId: body.customerId,
      promotionId: body.promotionId,
      pointsUsed: body.pointsUsed,
      payments,
      staffId: req.staff.id
    });
    db.exec('COMMIT');
    broadcast('orders', { id });
    broadcast('tables');
    if (result.creditAmount > 0) {
      broadcast('credits');
      broadcast('shifts');
    }
    logDiscount({ order, result, approval, staff: req.staff });
    res.json({ ok: true, total: result.total, subtotal: result.subtotal, discount: result.discount, tax: result.tax, service: result.service, change: result.change, pointsUsed: result.pointsUsed, pointsAmount: result.pointsAmount });
  } catch (e) {
    db.exec('ROLLBACK');
    res.status(e.status || 500).json({ error: e.status ? e.message : 'ငွေရှင်း မအောင်မြင်ပါ: ' + e.message });
  }
});

/* Offline queue: apply a whole draft (order + items + optional payment) once. */
ordersRouter.post('/api/sync/order', (req, res) => {
  const d = req.body || {};
  const clientRef = String(d.clientRef || '').trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(clientRef)) {
    return res.status(400).json({ error: 'Sync ကုဒ် မမှန်ပါ' });
  }
  const existing = db.prepare('SELECT id, order_no, status, total FROM orders WHERE client_ref = ?').get(clientRef);
  if (existing) {
    return res.json({ ...existing, duplicate: true });
  }

  const paidDraft = d.paid && Array.isArray(d.paid.payments) && d.paid.payments.length ? d.paid : null;
  if (paidDraft && req.staff.role === 'waiter') {
    return res.status(403).json({ error: 'ငွေရှင်းခွင့် မရှိပါ — ကောင်တာမှ ဝင်ရောက်ပါ' });
  }
  const items = Array.isArray(d.items) ? d.items.slice(0, 200) : [];
  if (!items.length) return res.status(400).json({ error: 'အော်ဒါတွင် ဟင်းမပါပါ' });

  const type = ['dine_in', 'takeaway', 'delivery'].includes(d.type) ? d.type : 'takeaway';
  const tableId = d.tableId ? Number(d.tableId) : null;
  const table = tableId ? db.prepare('SELECT id FROM tables WHERE id = ?').get(tableId) : null;
  let staffId = Number(d.staffId) || req.staff.id;
  if (!db.prepare('SELECT id FROM staff WHERE id = ? AND active = 1').get(staffId)) staffId = req.staff.id;
  const guests = Math.max(1, Math.round(Number(d.guests) || 1));
  /* Drafts are written on the till, sometimes hours before they sync, so the instant comes from the
   * client and the shop zone is applied here. The naive string is only a fallback for drafts that an
   * older build stored before epochs existed. */
  const openedAt = naiveShopTs(d.openedAtEpoch) || normalizeTs(d.openedAt);

  db.exec('BEGIN');
  try {
    const orderId = insertOrderWithNo(no => db.prepare(`INSERT INTO orders (order_no, table_id, type, guests, staff_id, customer_id, note, opened_at, client_ref)
      VALUES (?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now','localtime')), ?)`)
      .run(no, table ? table.id : null, type, guests, staffId,
        d.customerId ? Number(d.customerId) : null, String(d.note || '').slice(0, 500), openedAt, clientRef)).result.lastInsertRowid;

    const insItem = db.prepare(`INSERT INTO order_items
      (order_id, item_id, name, price, qty, note, status, sent_at, stock_deducted, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now','localtime')))`);
    const insMod = db.prepare('INSERT INTO order_item_modifiers (order_item_id, name, price) VALUES (?, ?, ?)');
    const cooking = [];

    for (const it of items) {
      const menu = it.itemId ? db.prepare('SELECT id, name, price FROM menu_items WHERE id = ?').get(Number(it.itemId)) : null;
      const name = menu?.name || String(it.name || '').trim();
      const price = Math.round(Number(menu ? menu.price : it.price));
      const qty = Math.round(Number(it.qty));
      if (!name || !Number.isFinite(price) || price < 0 || price > MAX_LINE_PRICE
          || !Number.isFinite(qty) || qty < 1 || qty > MAX_LINE_QTY) {
        throw new HttpError(400, 'ဟင်း အချက်အလက် မမှန်ပါ');
      }
      const status = ['cooking', 'served'].includes(it.status) ? it.status : 'new';
      const sentAt = status === 'new' ? null : (naiveShopTs(it.sentAtEpoch) || normalizeTs(it.sentAt) || openedAt);
      const oiId = insItem.run(orderId, menu ? menu.id : null, name, price, qty,
        String(it.note || '').slice(0, 300), status, sentAt, status === 'new' ? 0 : 1,
        naiveShopTs(it.createdAtEpoch) || normalizeTs(it.createdAt)).lastInsertRowid;
      for (const m of (Array.isArray(it.modifiers) ? it.modifiers : []).slice(0, 20)) {
        insMod.run(oiId, String(m.name || '').slice(0, 100), Math.min(MAX_LINE_PRICE, Math.max(0, Math.round(Number(m.price) || 0))));
      }
      if (status !== 'new' && menu) cooking.push({ itemId: menu.id, qty });
    }

    const { subtotal } = orderTotals(orderId);
    db.prepare('UPDATE orders SET subtotal = ?, total = ? WHERE id = ?').run(subtotal, subtotal, orderId);
    for (const c of cooking) applyRecipe(c.itemId, orderId, c.qty);

    let payResult = null;
    let syncApproval = null;
    if (paidDraft) {
      syncApproval = approveDiscount({
        orderId, discount: paidDraft.discount, settings: getSettings(), staff: req.staff, ownerPin: paidDraft.ownerPin
      });
      payResult = payOrderTx({ id: orderId, status: 'open', type, customer_id: d.customerId || null }, {
        discount: paidDraft.discount,
        customerId: paidDraft.customerId ?? d.customerId,
        promotionId: paidDraft.promotionId,
        payments: paidDraft.payments,
        staffId,
        paidAt: naiveShopTs(paidDraft.paidAtEpoch) || normalizeTs(paidDraft.paidAt),
        /* An offline bill was paid before the kitchen ever saw it — keep the dishes on the display. */
        closeKitchen: false
      });
    }

    db.exec('COMMIT');
    const saved = db.prepare('SELECT id, order_no, status, total FROM orders WHERE id = ?').get(orderId);
    if (payResult) logDiscount({ order: { id: orderId, order_no: saved.order_no, table_name: '' }, result: payResult, approval: syncApproval, staff: req.staff });
    broadcast('orders');
    broadcast('tables');
    if (payResult?.creditAmount > 0) {
      broadcast('credits');
      broadcast('shifts');
    }
    if (cooking.length) {
      broadcast('kitchen');
      broadcast('inventory');
    }
    res.json({ ...saved, duplicate: false, paid: payResult });
  } catch (e) {
    db.exec('ROLLBACK');
    if (e.status) return res.status(e.status).json({ error: e.message, code: 'SYNC_REJECTED' });
    res.status(500).json({ error: 'Sync မအောင်မြင်ပါ: ' + e.message });
  }
});

ordersRouter.post('/api/orders/:id/void', (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare(`SELECT o.*, t.name AS table_name
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE o.id = ?`).get(id);
  if (!order) return res.status(404).json({ error: 'မတွေ့ပါ' });
  if (order.status === 'void') return res.json({ ok: true });
  let voidApproval = null;
  if (order.status === 'paid') {
    try {
      voidApproval = billAuthority({ staff: req.staff, ownerPin: req.body?.ownerPin, action: 'delete' });
    } catch (e) {
      return res.status(e.status || 403).json({ error: e.message });
    }
  }
  const activeItems = db.prepare("SELECT * FROM order_items WHERE order_id = ? AND status != 'cancelled'").all(id);
  const reason = String(req.body?.reason || '').trim();
  if (activeItems.length > 0 && !reason) {
    return res.status(400).json({ error: 'ဘီလ်ပယ်ဖျက်ရသည့် အကြောင်းပြချက် ထည့်ပါ' });
  }
  const items = db.prepare('SELECT * FROM order_items WHERE order_id = ? AND stock_deducted = 1').all(id);
  const activeTotal = activeItems.reduce((s, it) => s + Math.round(it.price * it.qty), 0);

  /* A paid bill that is voided has to take its money with it. Otherwise the day's takings,
     the shift drawer and the customer's credit kept counting a bill the shop cancelled. */
  const refunded = order.status === 'paid'
    ? db.prepare(`SELECT p.method, COALESCE(m.name, p.method) AS name, p.amount
        FROM payments p LEFT JOIN payment_methods m ON m.code = p.method
        WHERE p.order_id = ? ORDER BY p.id`).all(id)
    : [];
  db.exec('BEGIN');
  try {
    if (order.status === 'paid' && db.prepare('SELECT 1 FROM credits WHERE order_id = ? AND paid > 0').get(id)) {
      throw new HttpError(400, 'ဤဘီလ်၏ အကြွေးကို ဖြတ်ပြီးသားမို့ ပျက်မရပါ — အကြွေးစာရင်းကို အရင် ပြန်ညှိပါ');
    }
    for (const it of items) applyRecipe(it.item_id, id, -it.qty);
    db.prepare('UPDATE order_items SET stock_deducted = 0 WHERE order_id = ?').run(id);
    db.prepare("UPDATE orders SET status='void', void_reason=?, voided_by=?, closed_at=datetime('now','localtime') WHERE id=?")
      .run(reason.slice(0, 300), req.staff?.id ?? null, id);
    if (order.status === 'paid') {
      db.prepare('DELETE FROM payments WHERE order_id = ?').run(id);
      db.prepare('DELETE FROM credits WHERE order_id = ? AND paid = 0').run(id);
      if (order.customer_id) {
        const ptsPer1000 = Number(getSettings().points_per_1000 || 0);
        const earned = ptsPer1000 > 0 ? Math.floor((Number(order.total) || 0) / 1000) * ptsPer1000 : 0;
        db.prepare('UPDATE customers SET points = MAX(0, points + ? - ?) WHERE id = ?')
          .run(Number(order.points_used) || 0, earned, order.customer_id);
      }
    }
    if (activeItems.length > 0 || order.total > 0) {
      const refundText = refunded.map(r => `${r.name} ${Number(r.amount).toLocaleString('en-US')}`).join(', ');
      logAudit({
        action: order.status === 'paid' ? 'paid_void' : 'order_void',
        orderId: id,
        orderNo: order.order_no,
        tableName: order.table_name || '',
        itemName: `${activeItems.length} မျိုး`,
        qty: activeItems.reduce((s, it) => s + (Number(it.qty) || 0), 0),
        amount: order.total || activeTotal,
        reason: (reason || 'ဘီလ်ပယ်ဖျက်ခြင်း')
          + (voidApproval?.approvedBy ? ` · ${voidApproval.approvedBy} (ဆိုင်ရှင်) အတည်ပြု` : '')
          + (refundText ? ` [ငွေပြန်အမ်း: ${refundText}]` : ''),
        reasonKey: RQ.BILL_VOIDED,
        reasonArgs: {
          user: String(reason || '').trim(),
          approver: voidApproval?.approvedBy || '',
          refunds: refunded.map(r => ({ method: r.method, name: r.name, amount: Number(r.amount) }))
        },
        staff: req.staff
      });
    }
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(e.status || 500).json({ error: e.message });
  }
  broadcast('orders', { id });
  broadcast('tables');
  broadcast('inventory');
  if (order.status === 'paid') {
    broadcast('credits');
    broadcast('shifts');
  }
  res.json({ ok: true });
});

/* A paid bill can still be wrong: one dish too many keyed, cash recorded as KBZPay,
   a discount mistyped. Rather than inventing new money arithmetic, the amend reverses
   what the void route reverses (payments, credit, points — never the stock, which
   follows the qty delta through applyRecipe) and replays payOrderTx with the corrected
   numbers, so tax/service/change/points come from the same rules the till already
   enforces. The bill keeps its original day bucket (paidAt = closed_at) and its
   original paying staff; the editor, the reason and any owner-PIN approval ride in the
   audit row. Adding or removing dishes is not an amend — that is a void. */
ordersRouter.post('/api/orders/:id/amend', (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare(`SELECT o.*, t.name AS table_name
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id WHERE o.id = ?`).get(id);
  if (!order) return res.status(404).json({ error: 'မတွေ့ပါ' });
  if (order.status !== 'paid') return res.status(400).json({ error: 'ငွေရှင်းပြီးသား ဘီလ်သာ ပြင်နိုင်ပါသည်' });
  if (db.prepare('SELECT 1 FROM credits WHERE order_id = ? AND paid > 0').get(id)) {
    return res.status(400).json({ error: 'ဤဘီလ်၏ အကြွေးကို ဖြတ်ပြီးသားမို့ ပြင်လို့ မရပါ — အကြွေးစာရင်းကို အရင် ပြန်ညှိပါ' });
  }
  const reason = String(req.body?.reason || '').trim();
  if (!reason) return res.status(400).json({ error: 'ဘီလ်ပြင်ရသည့် အကြောင်းပြချက် ထည့်ပါ' });
  let approval = null;
  try {
    approval = billAuthority({ staff: req.staff, ownerPin: req.body?.ownerPin, action: 'edit' });
  } catch (e) {
    return res.status(e.status || 403).json({ error: e.message });
  }

  const body = req.body || {};
  const lines = db.prepare("SELECT * FROM order_items WHERE order_id = ? AND status != 'cancelled'").all(id);
  const qtyChanges = [];
  for (const ri of (Array.isArray(body.items) ? body.items : [])) {
    const row = lines.find(it => it.id === Number(ri?.id));
    if (!row) return res.status(400).json({ error: 'ဘီလ်တွင် မပါသော ဟင်း ပြင်ရန် ကြိုးစားထားပါသည်' });
    const qty = Math.round(Number(ri.qty));
    if (!Number.isFinite(qty) || qty < 1 || qty > MAX_LINE_QTY) {
      return res.status(400).json({ error: `အရေအတွက် ၁ မှ ${MAX_LINE_QTY} အတွင်း ဖြစ်ရမည်` });
    }
    if (qty !== row.qty) qtyChanges.push({ row, qty });
  }

  const oldPayments = db.prepare('SELECT * FROM payments WHERE order_id = ? ORDER BY id').all(id);
  const payments = (Array.isArray(body.payments) && body.payments.length)
    ? body.payments
    : oldPayments.map(p => ({ method: p.method, amount: p.tendered, ref: p.ref || '' }));

  db.exec('BEGIN');
  try {
    for (const { row, qty } of qtyChanges) {
      if (row.stock_deducted) applyRecipe(row.item_id, row.order_id, qty - row.qty);
      db.prepare('UPDATE order_items SET qty = ? WHERE id = ?').run(qty, row.id);
    }
    /* Replaying a settlement must not smuggle a discount past the shop's ceiling:
       approveDiscount runs against the amended subtotal, so a granted cashier still
       needs an owner PIN for an over-ceiling discount. One PIN unlocks both gates. */
    const discApproval = approveDiscount({
      orderId: id, discount: body.discount != null ? body.discount : order.discount,
      settings: getSettings(), staff: req.staff, ownerPin: body.ownerPin
    });
    const approver = approval.approvedBy || discApproval.approvedBy || '';
    /* reverse the money exactly like a paid void, minus the stock side … */
    db.prepare('DELETE FROM payments WHERE order_id = ?').run(id);
    db.prepare('DELETE FROM credits WHERE order_id = ? AND paid = 0').run(id);
    if (order.customer_id) {
      const ptsPer1000 = Number(getSettings().points_per_1000 || 0);
      const earned = ptsPer1000 > 0 ? Math.floor((Number(order.total) || 0) / 1000) * ptsPer1000 : 0;
      db.prepare('UPDATE customers SET points = MAX(0, points + ? - ?) WHERE id = ?')
        .run(Number(order.points_used) || 0, earned, order.customer_id);
    }
    /* … and replay the till's own settlement with the corrected numbers. */
    db.prepare("UPDATE orders SET status = 'open' WHERE id = ?").run(id);
    const open = db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
    const result = payOrderTx(open, {
      discount: body.discount != null ? body.discount : order.discount,
      customerId: body.customerId != null ? body.customerId : order.customer_id,
      promotionId: order.promotion_id,
      pointsUsed: body.pointsUsed != null ? body.pointsUsed : order.points_used,
      payments,
      staffId: oldPayments[0]?.staff_id ?? order.staff_id,
      paidAt: order.closed_at,
      closeKitchen: false
    });
    logAudit({
      action: 'bill_amend',
      orderId: id,
      orderNo: order.order_no,
      tableName: order.table_name || '',
      itemName: `${lines.length} မျိုး`,
      qty: qtyChanges.reduce((s, c) => s + (c.qty - c.row.qty), 0),
      amount: result.total,
      reason: reason + (approver ? ` · ${approver} (ဆိုင်ရှင်) အတည်ပြု` : ''),
      reasonKey: RQ.BILL_AMENDED,
      reasonArgs: {
        user: reason,
        approver,
        before: {
          total: order.total, discount: order.discount,
          payments: oldPayments.map(p => ({ method: p.method, amount: p.amount }))
        },
        after: {
          total: result.total, discount: result.discount,
          payments: payments.map(p => ({ method: String(p.method || 'cash'), amount: Math.round(Number(p.amount) || 0) }))
        },
        qtyChanges: qtyChanges.map(c => ({ item: c.row.name, from: c.row.qty, to: c.qty }))
      },
      staff: req.staff
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(e.status || 500).json({ error: e.status ? e.message : 'ဘီလ်ပြင်ဆင်မှု မအောင်မြင်ပါ: ' + e.message });
  }
  broadcast('orders', { id });
  broadcast('tables');
  broadcast('inventory');
  broadcast('credits');
  broadcast('shifts');
  const saved = db.prepare('SELECT total, discount, change_amount, closed_at FROM orders WHERE id = ?').get(id);
  res.json({ ok: true, ...saved });
});

/* A table is taken the moment it is tapped, so backing out of an untouched bill used to
   leave it "occupied · 0 ကျပ်" for ever. Any staff may drop their own empty bill —
   anything with a dish still needs the normal void with a reason. */
ordersRouter.post('/api/orders/:id/discard', (req, res) => {
  const id = Number(req.params.id);
  const order = db.prepare('SELECT id, status FROM orders WHERE id = ?').get(id);
  if (!order) return res.status(404).json({ error: 'မတွေ့ပါ' });
  if (order.status !== 'open') return res.json({ ok: true, skipped: true });
  const dishes = db.prepare("SELECT COUNT(*) AS c FROM order_items WHERE order_id = ? AND status != 'cancelled'").get(id).c;
  if (dishes > 0) return res.status(400).json({ error: 'ဟင်းပါသော ဘီလ်ကို ပယ်ဖျက်ရသည့် အကြောင်းပြချက်ဖြင့် ပယ်ပါ' });
  db.prepare("UPDATE orders SET status='void', void_reason=?, closed_at=datetime('now','localtime') WHERE id=? AND status='open'")
    .run('ဗလာ ဘီလ် — စားပွဲ ပြန်လွှတ်ခြင်း', id);
  broadcast('orders', { id });
  broadcast('tables');
  res.json({ ok: true });
});

