import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
const base = 'http://127.0.0.1:3000';
const store = JSON.parse(fs.readFileSync('scripts/.verify-tokens.json', 'utf8'));
const auth = { Authorization: `Bearer ${store.cashier.token}`, 'Content-Type': 'application/json' };
const call = async (p, method = 'GET', body) => {
  const r = await fetch(base + p, { method, headers: auth, body: body ? JSON.stringify(body) : undefined });
  let d = {}; try { d = await r.json(); } catch {}
  return { s: r.status, d };
};
const db = new DatabaseSync('data/pos.db', { readOnly: true });
const pick = db.prepare('SELECT id, name, price FROM menu_items WHERE available = 1 AND price > 0 ORDER BY id LIMIT 1').get();
console.log('menu item:', pick.id, pick.name, pick.price);

const o = await call('/api/orders', 'POST', { type: 'takeaway', guests: 1, note: 'bottom-bar verify' });
console.log('create order:', o.s, JSON.stringify(o.d));
const oid = o.d.id;
const li = await call(`/api/orders/${oid}/items`, 'POST', { itemId: pick.id, qty: 1 });
console.log('add item:', li.s, JSON.stringify(li.d));
const pay = await call(`/api/orders/${oid}/pay`, 'POST', {});
console.log('pay:', pay.s, JSON.stringify(pay.d).slice(0, 160));

const created = { orderId: oid, orderItemId: li.d.id, orderNo: db.prepare('SELECT order_no FROM orders WHERE id = ?').get(oid)?.order_no };
for (const role of Object.keys(store)) {
  const b = await fetch(base + '/api/bootstrap', { headers: { Authorization: `Bearer ${store[role].token}` } }).then(r => r.json());
  console.log(`${role.padEnd(8)} todayOrderCount=${b.todayOrderCount} kitchen=${b.kitchenCount}`);
}
fs.writeFileSync('scripts/.verify-created.json', JSON.stringify(created, null, 1));
console.log('created rows:', JSON.stringify(created));
