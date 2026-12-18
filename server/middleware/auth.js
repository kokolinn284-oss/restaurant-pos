import crypto from 'node:crypto';
import { db } from '../db.js';

export const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
export const bearer = (req) => {
  const raw = req.headers.authorization || '';
  return raw.startsWith('Bearer ') ? raw.slice(7) : '';
};
export const SESSION_DAYS = 7;

export const loginAttempts = new Map();
export const LOGIN_WINDOW_MS = 10 * 60 * 1000;
export const LOGIN_MAX_ATTEMPTS = 10;
export function loginBlocked(ip) {
  const rec = loginAttempts.get(ip);
  if (!rec) return false;
  if (Date.now() - rec.first > LOGIN_WINDOW_MS) { loginAttempts.delete(ip); return false; }
  return rec.count >= LOGIN_MAX_ATTEMPTS;
}
export function noteLoginFailure(ip) {
  const now = Date.now();
  if (loginAttempts.size > 500) {
    for (const [k, v] of loginAttempts) {
      if (now - v.first > LOGIN_WINDOW_MS) loginAttempts.delete(k);
    }
  }
  const rec = loginAttempts.get(ip);
  if (!rec || now - rec.first > LOGIN_WINDOW_MS) loginAttempts.set(ip, { first: now, count: 1 });
  else rec.count += 1;
}

export function getStaffByToken(token) {
  if (!token) return null;
  return db.prepare(`
    SELECT s.id, s.name, s.role FROM sessions ss
    JOIN staff s ON s.id = ss.staff_id
    WHERE ss.token_hash = ? AND s.active = 1 AND ss.expires_at > datetime('now','localtime')
  `).get(sha256(token)) || null;
}

export const WAITER_DENY = [
  ['*', /^\/(shifts|reports|settings|backup|staff|credits|credit-payments|expenses|expense-categories)(\/|$)/],
  ['*', /^\/(suppliers|purchase-orders|goods-receipts|supplier-ledger|analytics|audit-logs|stock-counts|stock-moves|categories)(\/|$)/],
  ['POST|PATCH|PUT|DELETE', /^\/payment-methods(\/|$)/],
  ['POST', /^\/orders\/\d+\/(pay|void)$/],
  ['PATCH', /^\/customers(\/|$)/],
  ['POST|PATCH|PUT|DELETE', /^\/(items|categories|inventory|promotions|tables|stations|menu-units|product-categories|product-units|recipes|upload)(\/|$)/]
];
export const CASHIER_DENY = [
  ['*', /^\/(backup|staff|audit-logs)(\/|$)/],
  ['POST|PATCH|PUT|DELETE', /^\/settings(\/|$)/],
  ['POST|PATCH|PUT|DELETE', /^\/expense-categories(\/|$)/],
  ['POST|PATCH|PUT|DELETE', /^\/payment-methods(\/|$)/],
  ['POST', /^\/(items|inventory)\/bulk-delete(\/|$)/],
  // Cashier may quick-add a product category/unit (Inventory.jsx inline flow) but must not rename or delete master data.
  ['PATCH|PUT', /^\/(product-categories|product-units)(\/|$)/],
  ['DELETE', /^\/(items|categories|tables|promotions|expenses|inventory|product-categories|product-units)(\/|$)/]
];
export function canAccess(role, method, reqPath) {
  if (role === 'owner') return true;
  const rules = role === 'waiter' ? WAITER_DENY : CASHIER_DENY;
  for (const [methods, re] of rules) {
    if (!re.test(reqPath)) continue;
    if (methods === '*' || methods.split('|').includes(method)) return false;
  }
  return true;
}

export const PUBLIC_API = new Set(['/health', '/auth/login', '/shop', '/catalog/events', '/catalog/menu', '/catalog/tables', '/catalog/order', '/catalog/orders']);

export function authMiddleware(req, res, next) {
  if (PUBLIC_API.has(req.path)) return next();
  const staff = getStaffByToken(bearer(req));
  if (!staff) return res.status(401).json({ error: 'ပြန်လည် ဝင်ရောက်ပါ' });
  if (!canAccess(staff.role, req.method, req.path)) {
    return res.status(403).json({ error: 'ဒီလုပ်ဆောင်ချက်အတွက် ခွင့်ပြုချက် မရှိပါ' });
  }
  req.staff = staff;
  next();
}
