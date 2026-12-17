import fs from 'node:fs';
const base = 'http://127.0.0.1:3000';
const store = JSON.parse(fs.readFileSync('scripts/.verify-tokens.json', 'utf8'));
const created = JSON.parse(fs.readFileSync('scripts/.verify-created.json', 'utf8'));
const auth = { Authorization: `Bearer ${store.cashier.token}`, 'Content-Type': 'application/json' };
const pay = await fetch(`${base}/api/orders/${created.orderId}/pay`, { method: 'POST', headers: auth, body: JSON.stringify({ payments: [{ method: 'cash', amount: 6825 }] }) });
console.log('pay:', pay.status, JSON.stringify(await pay.json()).slice(0, 220));
for (const role of Object.keys(store)) {
  const b = await fetch(base + '/api/bootstrap', { headers: { Authorization: `Bearer ${store[role].token}` } }).then(r => r.json());
  console.log(`${role.padEnd(8)} todayOrderCount=${b.todayOrderCount}`);
}
