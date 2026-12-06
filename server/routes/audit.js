import { Router } from 'express';
import { db } from '../db.js';
import { ymdLocal } from '../utils/helpers.js';

export const auditRouter = Router();

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_LIMIT = 200;

function day(raw, fallback) {
  const s = String(raw || '').slice(0, 10);
  return DATE_RE.test(s) ? s : fallback;
}

function clampInt(raw, min, max, fallback) {
  const n = Math.round(Number(raw));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

/* The audit trail is the owner's paper: every cancel, qty cut, refused price and
   void lands here, so it is owner-only and read-only. */
auditRouter.get('/api/audit-logs', (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ခွင့်ပြုချက် မရှိပါ' });

  const to = day(req.query.to, ymdLocal());
  const from = day(req.query.from, ymdLocal(new Date(Date.now() - 6 * 86400000)));
  const action = String(req.query.action || '').trim().slice(0, 40);
  const staffId = Number(req.query.staff_id) || null;
  const q = String(req.query.q || '').trim().slice(0, 60);
  const limit = clampInt(req.query.limit, 1, MAX_LIMIT, 50);
  const offset = clampInt(req.query.offset, 0, 1000000, 0);

  const where = ['date(a.created_at) BETWEEN ? AND ?'];
  const args = [from, to];
  if (action) { where.push('a.action = ?'); args.push(action); }
  if (staffId) { where.push('a.staff_id = ?'); args.push(staffId); }
  if (q) {
    where.push(`(a.item_name LIKE ? OR a.order_no LIKE ? OR a.table_name LIKE ?
                 OR a.reason LIKE ? OR a.staff_name LIKE ? OR a.action LIKE ?)`);
    args.push(...Array(6).fill(`%${q}%`));
  }
  const whereSql = where.join(' AND ');

  const rows = db.prepare(`
    SELECT a.*, COALESCE(NULLIF(a.staff_name, ''), s.name, '—') AS actor_name
    FROM audit_logs a LEFT JOIN staff s ON s.id = a.staff_id
    WHERE ${whereSql}
    ORDER BY a.id DESC LIMIT ? OFFSET ?
  `).all(...args, limit, offset);

  const total = db.prepare(`SELECT COUNT(*) AS n FROM audit_logs a WHERE ${whereSql}`).get(...args).n;

  const actions = db.prepare(`
    SELECT a.action, COUNT(*) AS n FROM audit_logs a
    WHERE date(a.created_at) BETWEEN ? AND ?
    GROUP BY a.action ORDER BY n DESC
  `).all(from, to);

  const staffRows = db.prepare(`
    SELECT DISTINCT a.staff_id AS id, COALESCE(NULLIF(a.staff_name, ''), s.name, '—') AS name
    FROM audit_logs a LEFT JOIN staff s ON s.id = a.staff_id
    WHERE a.staff_id IS NOT NULL AND date(a.created_at) BETWEEN ? AND ?
    ORDER BY name
  `).all(from, to);

  res.json({ from, to, rows, total: Number(total) || 0, actions, staff: staffRows, limit, offset });
});
