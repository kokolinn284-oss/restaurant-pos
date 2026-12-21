import { Router } from 'express';
import crypto from 'node:crypto';
import { db, getSettings, insertOrderWithNo } from '../db.js';
import { getStations } from '../utils/helpers.js';
import { broadcast } from '../services/sse.js';

export const catalogRouter = Router();

const catalogOrderHits = new Map();
const CATALOG_WINDOW_MS = 10 * 60 * 1000;
const CATALOG_MAX_ORDERS = 15;

function catalogRateLimited(ip) {
  const now = Date.now();
  if (catalogOrderHits.size > 500) {
    for (const [k, rec] of catalogOrderHits) {
      if (now - rec.first > CATALOG_WINDOW_MS) catalogOrderHits.delete(k);
    }
  }
  const rec = catalogOrderHits.get(ip);
  if (!rec || now - rec.first > CATALOG_WINDOW_MS) {
    catalogOrderHits.set(ip, { first: now, count: 1 });
    return false;
  }
  rec.count += 1;
  return rec.count > CATALOG_MAX_ORDERS;
}

catalogRouter.get('/api/catalog/menu', (req, res) => {
  const settings = getSettings();
  const categories = db.prepare('SELECT * FROM categories ORDER BY sort, id').all();
  const items = db.prepare('SELECT id, category_id, name, price, unit, available, sort, is_alcohol, station, image, code FROM menu_items WHERE available = 1 ORDER BY sort, id').all();
  res.json({
    shop: {
      name: settings.shop_name || 'စည်တော်ကြီး စားသောက်ဆိုင်',
      name_en: settings.shop_name_en || 'Si Daw Gyi Restaurant',
      phone: settings.phone || '',
      address: settings.address || '',
      logo: settings.logo_url || '',
      icon_version: String(settings.pwa_icon_version || ''),
      theme_color: String(settings.theme_color || '#0e9f6e'),
      tax_rate: Number(settings.tax_rate || 0),
      service_rate: Number(settings.service_rate || 0)
    },
    categories,
    items,
    stations: getStations()
  });
});

catalogRouter.get('/api/catalog/tables', (req, res) => {
  const tables = db.prepare(`
    SELECT t.id, t.name, t.zone, t.seats,
           (SELECT COUNT(*) FROM orders o WHERE o.table_id = t.id AND o.status = 'open') AS is_busy
    FROM tables t ORDER BY t.zone, t.id
  `).all();
  res.json(tables);
});

catalogRouter.post('/api/catalog/order', (req, res) => {
  const ip = req.ip || 'unknown';
  if (catalogRateLimited(ip)) {
    return res.status(429).json({ error: 'အော်ဒါတင်မှု များလွန်းနေပါသည် — ခဏနေရင် ပြန်စမ်းပါ' });
  }
  const { type: rawType = 'dine_in', tableId = null, customerName = '', customerPhone = '', note = '', items = [] } = req.body || {};
  const type = ['dine_in', 'takeaway', 'delivery'].includes(rawType) ? rawType : 'dine_in';
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'မှာယူမည့် ဟင်းပွဲများ ရွေးချယ်ပေးပါ' });
  }
  if (type === 'dine_in' && !tableId) {
    return res.status(400).json({ error: 'စားပွဲ ရွေးချယ်ပေးပါ' });
  }
  if (type === 'takeaway' && !String(customerPhone).trim() && !String(customerName).trim()) {
    return res.status(400).json({ error: 'ဖောက်သည် အမည် သို့မဟုတ် ဖုန်းနံပါတ် ဖြည့်သွင်းပါ' });
  }

  let tableName = '';
  let resolvedTableId = null;
  if (tableId != null && tableId !== '') {
    const tbl = db.prepare('SELECT id, name FROM tables WHERE id = ?').get(Number(tableId));
    if (!tbl) return res.status(400).json({ error: 'စားပွဲ မတွေ့ပါ' });
    resolvedTableId = tbl.id;
    tableName = tbl.name;
  }

  if (items.length > 50) return res.status(400).json({ error: 'ဟင်းပွဲ အရေအတွက် များလွန်းပါ' });
  const itemIds = [...new Set(items.map(it => Number(it.id)).filter(n => Number.isInteger(n) && n > 0))];
  const menuRows = itemIds.length
    ? db.prepare(`SELECT * FROM menu_items WHERE available = 1 AND id IN (${itemIds.map(() => '?').join(',')})`).all(...itemIds)
    : [];
  const menuMap = new Map(menuRows.map(m => [m.id, m]));

  const validated = [];
  for (const it of items) {
    const mi = menuMap.get(Number(it.id));
    if (!mi) {
      return res.status(400).json({ error: 'ရွေးထားသော ဟင်းပွဲ မတွေ့ပါ သို့မဟုတ် ပိတ်ထားပါသည်' });
    }
    const qty = Math.min(99, Math.max(1, Math.round(Number(it.qty) || 1)));
    const itemNote = String(it.note || '').slice(0, 200);
    validated.push({ mi, qty, itemNote });
  }

  const settings = getSettings();
  const taxRate = Number(settings.tax_rate || 0);
  const serviceRate = Number(settings.service_rate || 0);

  db.exec('BEGIN');
  try {
    const cleanNote = note ? `[Online Order] ${String(note).slice(0, 300)}` : '[Online Order]';
    const publicToken = crypto.randomBytes(16).toString('hex');

    const { orderNo, result: r } = insertOrderWithNo(no => db.prepare(`
      INSERT INTO orders (order_no, table_id, type, guests, staff_id, customer_name, customer_phone, source, note, public_token)
      VALUES (?, ?, ?, ?, NULL, ?, ?, 'online', ?, ?)
    `).run(no, resolvedTableId, type, 1, String(customerName || '').trim().slice(0, 100) || 'အွန်လိုင်း ဖောက်သည်', String(customerPhone || '').trim().slice(0, 40), cleanNote, publicToken));

    const orderId = r.lastInsertRowid;
    const insItem = db.prepare(`
      INSERT INTO order_items (order_id, item_id, name, price, qty, note, status)
      VALUES (?, ?, ?, ?, ?, ?, 'new')
    `);

    let subtotal = 0;
    for (const { mi, qty, itemNote } of validated) {
      insItem.run(orderId, mi.id, mi.name, mi.price, qty, itemNote);
      subtotal += mi.price * qty;
    }

    const tax = Math.round(subtotal * taxRate / 100);
    const service = Math.round(subtotal * serviceRate / 100);
    const total = subtotal + tax + service;

    db.prepare('UPDATE orders SET subtotal = ?, tax = ?, service = ?, total = ? WHERE id = ?')
      .run(subtotal, tax, service, total, orderId);
    db.exec('COMMIT');

    broadcast('orders', { id: orderId });
    broadcast('tables');
    broadcast('kitchen');

    res.json({
      ok: true,
      orderId,
      orderNo,
      token: publicToken,
      subtotal,
      tax,
      service,
      total,
      type,
      tableName,
      itemCount: validated.length
    });
  } catch (e) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'အော်ဒါတင်ခြင်း မအောင်မြင်ပါ: ' + e.message });
  }
});

function customerOrderState(order, items) {
  if (order.status === 'void') return 'cancelled';
  if (order.status === 'paid') return 'completed';
  if (!order.confirmed_at) return 'pending';
  const active = items.filter(i => i.status !== 'cancelled');
  if (active.length > 0 && active.every(i => i.status === 'served')) return 'served';
  if (active.some(i => i.status === 'cooking')) return 'preparing';
  return 'confirmed';
}

catalogRouter.get('/api/catalog/orders', (req, res) => {
  const tokens = String(req.query.tokens || '')
    .split(',').map(s => s.trim()).filter(s => /^[a-f0-9]{32}$/.test(s)).slice(0, 30);
  if (tokens.length === 0) return res.json([]);
  const rows = db.prepare(`
    SELECT o.id, o.order_no, o.type, o.status, o.total, o.confirmed_at, o.opened_at, o.closed_at,
           o.public_token, t.name AS table_name
    FROM orders o LEFT JOIN tables t ON t.id = o.table_id
    WHERE o.public_token IN (${tokens.map(() => '?').join(',')})
    ORDER BY o.id DESC
  `).all(...tokens);
  const itemStmt = db.prepare('SELECT name, price, qty, note, status FROM order_items WHERE order_id = ? ORDER BY id');
  res.json(rows.map(o => {
    const items = itemStmt.all(o.id);
    return {
      id: o.id,
      token: o.public_token,
      orderNo: o.order_no,
      type: o.type,
      tableName: o.table_name || '',
      total: o.total,
      openedAt: o.opened_at,
      closedAt: o.closed_at,
      state: customerOrderState(o, items),
      items: items.map(i => ({ name: i.name, price: i.price, qty: i.qty, note: i.note, status: i.status }))
    };
  }));
});
