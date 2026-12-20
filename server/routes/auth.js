import { Router } from 'express';
import crypto from 'node:crypto';
import { db, getSettings, verifyPinAsync } from '../db.js';
import { sha256, bearer, SESSION_DAYS, loginBlocked, noteLoginFailure, loginAttempts } from '../middleware/auth.js';
import { isDemo, demoHint } from '../utils/demo.js';

export const authRouter = Router();

authRouter.get('/api/shop', (req, res) => {
  const s = getSettings();
  res.json({ shop_name: s.shop_name, shop_name_en: s.shop_name_en, address: s.address, phone: s.phone, logo_url: s.logo_url || '', demo: isDemo(), demo_hint: demoHint() });
});

authRouter.post('/api/auth/login', async (req, res, next) => {
  try {
  const ip = req.ip || 'unknown';
  if (loginBlocked(ip)) {
    return res.status(429).json({ error: 'PIN မှားယွင်းမှု များလာပါတယ် — ခဏနေရင် ပြန်စမ်းပါ' });
  }
  const raw = String(req.body?.pin || '');
  const candidates = db.prepare('SELECT id, name, role, pin FROM staff WHERE active = 1').all();
  let staff = null;
  if (raw) {
    for (const c of candidates) {
      if (await verifyPinAsync(raw, c.pin)) { staff = c; break; }
    }
  }
  if (!staff) {
    noteLoginFailure(ip);
    return res.status(401).json({ error: 'PIN မှားနေပါတယ်' });
  }
  loginAttempts.delete(ip);
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare(`INSERT INTO sessions (token_hash, staff_id, expires_at)
    VALUES (?, ?, datetime('now','localtime','+${SESSION_DAYS} days'))`).run(sha256(token), staff.id);
  res.json({ staff: { id: staff.id, name: staff.name, role: staff.role }, token });
  } catch (e) { next(e); }
});

authRouter.post('/api/auth/logout', (req, res) => {
  const token = bearer(req);
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  res.json({ ok: true });
});
