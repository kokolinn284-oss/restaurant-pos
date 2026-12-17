const pins = { owner: '1234', cashier: '1111', waiter: '2222' };
const base = 'http://127.0.0.1:3000';
const out = {};
for (const [role, pin] of Object.entries(pins)) {
  const l = await fetch(`${base}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin })
  });
  const lj = await l.json();
  if (!lj.token) { console.log(role, 'LOGIN FAILED', l.status, JSON.stringify(lj)); continue; }
  const b = await fetch(`${base}/api/bootstrap`, { headers: { Authorization: `Bearer ${lj.token}` } });
  const bj = await b.json();
  out[role] = { token: lj.token, boot: bj };
  console.log(`${role.padEnd(8)} dbRole=${lj.staff.role} todayOrderCount=${JSON.stringify(bj.todayOrderCount)} fieldPresent=${'todayOrderCount' in bj} kitchen=${bj.kitchenCount} bar=${bj.barCount} lowStock=${bj.lowStockCount} shift=${bj.shift ? 'open' : 'none'}`);
}
const fs = await import('node:fs');
fs.writeFileSync('scripts/.verify-tokens.json', JSON.stringify(out, null, 1));
