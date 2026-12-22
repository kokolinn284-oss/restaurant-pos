import { Router } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { db, DATA_DIR, getSettings, setSettings, tableStatus, hashPin, verifyPin, verifyPinAsync, createSnapshot, removeSnapshot } from '../db.js';
import { sha256, bearer } from '../middleware/auth.js';
import { ymdLocal, getStations, getUnits, resolveStation, readSettingsList, saveSettingsList, pageParams, sendPaged, timezoneReport, sqliteTimezone } from '../utils/helpers.js';
import { broadcast } from '../services/sse.js';
import { buildReceiptText, buildKitchenText, buildSampleReceiptText, runPrinter } from '../services/printer.js';
import { currentShift } from './finance.js';
import { isDemo } from '../utils/demo.js';
import { logAudit } from '../services/audit-trail.js';
import { RQ } from '../services/audit-reasons.js';
import { PERMISSION_MODULES, DEFAULT_ROLE_PERMISSIONS, getRolePermissions, saveRolePermissions, resetRolePermissions } from '../services/permissions.js';

const ROLE_LABEL = { owner: 'ဆိုင်ရှင်', cashier: 'ကောင်တာ', waiter: 'စားပွဲထိုး' };
/* Only the owner-facing knobs get named; the rest are counted so the log stays Burmese. */
const SETTING_LABEL = {
  shop_name: 'ဆိုင်အမည်', shop_name_en: 'ဆိုင်အမည် (အင်္ဂလိပ်)', address: 'လိပ်စာ', phone: 'ဖုန်း',
  tax_rate: 'အခွန်နှုန်း', service_rate: 'ဝန်ဆောင်ခ နှုန်း', max_discount_pct: 'အများဆုံး လျှော့ရာခိုင်',
  point_value: 'မှတ်စု တန်ဖိုး', printer_mode: 'ပရင့်တာ နည်းလမ်း', printer_name: 'ပရင့်တာ အမည်',
  printer_host: 'ပရင့်တာ လိပ်စာ', printer_port: 'ပရင့်တာ ပို့တ်', footer: 'အောက်စာ', header: 'အပေါ်စာ',
  receipt_printer_width: 'စာရွာအရွယ်', receipt_template: 'ဘောက်ချာ ပုံစံ',
  receipt_alcohol_note: 'အရက် သတိပေး စာသား'
};

/* Unsaved draft values the studio may pass to Test Print without touching settings. */
const TEST_OPTION_KEYS = new Set([
  'shop_name', 'shop_name_en', 'address', 'phone', 'footer', 'tax_rate', 'service_rate',
  'receipt_printer_width', 'receipt_template', 'receipt_show_table', 'receipt_show_staff',
  'receipt_show_customer', 'receipt_show_tax', 'receipt_show_payments', 'receipt_show_logo',
  'receipt_show_phone',
  'receipt_font_size', 'receipt_line_spacing', 'receipt_text_darkness', 'receipt_feed_lines',
  'receipt_tagline', 'receipt_header_title', 'receipt_auto_print', 'receipt_alcohol_note'
]);

function withTestOptions(base, extra) {
  const out = { ...base };
  if (extra && typeof extra === 'object') {
    for (const k of TEST_OPTION_KEYS) {
      if (Object.prototype.hasOwnProperty.call(extra, k) && ['string', 'number', 'boolean'].includes(typeof extra[k])) {
        out[k] = String(extra[k]);
      }
    }
  }
  return out;
}

/* A change part is a plain label or a template carrying the old/new values, so the audit row
   keeps searchable prose while client/src/auditReasons.js rebuilds the line in another language. */
const changesProse = (parts) => parts
  .map((p) => (typeof p === 'string' ? p : p.tpl.replace('{from}', p.from).replace('{to}', p.to)))
  .filter(Boolean)
  .join(' · ');

export const settingsRouter = Router();

const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

const ALLOWED_UPLOAD_EXT = new Set(['png', 'jpg', 'jpeg', 'webp']);
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

function matchesImageMagic(buf, ext) {
  if (buf.length < 12) return false;
  if (ext === 'png') return buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
  if (ext === 'jpg') return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  if (ext === 'webp') return buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP';
  return false;
}

settingsRouter.post('/api/upload', (req, res) => {
  const { data } = req.body || {};
  if (!data) return res.status(400).json({ error: 'ပုံဒေတာ မပါရှိပါ' });
  const match = String(data).match(/^data:image\/([a-zA-Z0-9]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (!match) return res.status(400).json({ error: 'မှားယွင်းသော ပုံဖော်မတ် ဖြစ်နေပါသည်' });
  let ext = match[1].toLowerCase();
  if (!ALLOWED_UPLOAD_EXT.has(ext)) {
    return res.status(400).json({ error: 'PNG, JPG, WebP ပုံများကိုသာ တင်နိုင်ပါသည်' });
  }
  if (ext === 'jpeg') ext = 'jpg';
  const buf = Buffer.from(match[2], 'base64');
  if (buf.length === 0 || buf.length > MAX_UPLOAD_BYTES) {
    return res.status(400).json({ error: 'ပုံအရွယ်အစား 5MB ထက် မကျော်ရပါ' });
  }
  if (!matchesImageMagic(buf, ext)) {
    return res.status(400).json({ error: 'ပုံဖိုင် အစစ်အမှန် မဟုတ်ပါ' });
  }
  const safeName = `img_${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, safeName), buf);
  res.json({ url: `/uploads/${safeName}` });
});

/* Square 192/512 PNG install icons, generated client-side (no native image deps).
   Written under fixed names so the dynamic manifest can reference them with a
   cache-busting version; the owner's logo upload carries the version into settings. */
settingsRouter.post('/api/settings/pwa-icons', (req, res) => {
  const decodePng = (du) => {
    const m = String(du || '').match(/^data:image\/png;base64,([A-Za-z0-9+/=\r\n]+)$/);
    if (!m) return null;
    const buf = Buffer.from(m[1], 'base64');
    const png = buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47;
    return buf.length && buf.length <= MAX_UPLOAD_BYTES && png ? buf : null;
  };
  const a = decodePng(req.body?.png192);
  const b = decodePng(req.body?.png512);
  if (!a || !b) return res.status(400).json({ error: 'PNG icon ဒေတာ မမှန်ပါ' });
  try {
    fs.writeFileSync(path.join(UPLOADS_DIR, 'pwa-icon-192.png'), a);
    fs.writeFileSync(path.join(UPLOADS_DIR, 'pwa-icon-512.png'), b);
  } catch {
    return res.status(500).json({ error: 'Icon ဖိုင် မသိမ်းနိုင်ပါ' });
  }
  const version = String(Date.now());
  setSettings({ pwa_icon_version: version });
  broadcast('settings');
  res.json({ ok: true, version });
});

settingsRouter.get('/api/health', (req, res) => {
  // a probe that only proves Express is listening reports "healthy" while the till cannot
  // save a single bill. BEGIN IMMEDIATE takes the write lock (rolled back at once, so it
  // changes nothing) — that is what actually fails when the ledger is stuck or unreadable.
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec('ROLLBACK');
    const tz = timezoneReport();
    res.json({
      ok: true, db: 'up', uptime: Math.round(process.uptime()),
      timezone: tz.timeZone, tzOffsetMinutes: tz.offsetMinutes,
      sqliteTzOffsetMinutes: tz.sqliteOffsetMinutes, tzConsistent: tz.consistent,
      demo: isDemo()
    });
  } catch (e) {
    res.status(503).json({ ok: false, error: 'database မဖတ်ရနိုင်ပါ' });
  }
});


settingsRouter.get('/api/bootstrap', (req, res) => {
  res.json({
    settings: getSettings(),
    categories: db.prepare('SELECT * FROM categories ORDER BY sort, id').all(),
    items: db.prepare('SELECT * FROM menu_items ORDER BY sort, id').all(),
    stations: getStations(),
    units: getUnits(),
    tables: tableStatus(),
    staff: db.prepare('SELECT id, name, role, active FROM staff ORDER BY id').all(),
    customers: db.prepare('SELECT * FROM customers ORDER BY id DESC').all(),
    openOrders: db.prepare(`
      SELECT o.id, o.order_no, o.table_id, o.type, o.total, o.opened_at, o.guests, o.source, o.confirmed_at,
             o.customer_name, o.customer_phone, t.name AS table_name,
             (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id AND i.status != 'cancelled') AS item_count
      FROM orders o LEFT JOIN tables t ON t.id = o.table_id
      WHERE o.status = 'open' ORDER BY o.opened_at
    `).all(),
    reservations: db.prepare(`
      SELECT r.*, t.name AS table_name FROM reservations r LEFT JOIN tables t ON t.id = r.table_id
      WHERE r.status = 'booked' AND date(r.reserved_at) >= date('now','localtime')
      ORDER BY r.reserved_at LIMIT 50
    `).all(),
    creditOutstanding: db.prepare('SELECT COALESCE(SUM(amount - paid), 0) AS amount FROM credits WHERE settled_at IS NULL').get().amount,
    shift: currentShift(),
    promotions: db.prepare('SELECT * FROM promotions ORDER BY active DESC, id').all(),
    lowStockCount: db.prepare('SELECT COUNT(*) AS c FROM inventory_items WHERE deleted_at IS NULL AND qty <= reorder_level').get().c,
    // bills settled today — drives the day's-sales badge on the mobile bar
    todayOrderCount: db.prepare("SELECT COUNT(*) AS c FROM orders WHERE status = 'paid' AND date(closed_at) = date('now','localtime')").get().c,
    kitchenCount: db.prepare("SELECT COUNT(*) AS c FROM order_items i JOIN orders o ON o.id = i.order_id AND o.status IN ('open','paid') LEFT JOIN menu_items m ON m.id = i.item_id WHERE i.status = 'cooking' AND COALESCE(m.station, 'kitchen') = 'kitchen'").get().c,
    barCount: db.prepare("SELECT COUNT(*) AS c FROM order_items i JOIN orders o ON o.id = i.order_id AND o.status IN ('open','paid') LEFT JOIN menu_items m ON m.id = i.item_id WHERE i.status = 'cooking' AND m.station = 'bar'").get().c,
    stationCounts: db.prepare(`
      SELECT COALESCE(m.station, 'kitchen') AS station, COUNT(*) AS c
      FROM order_items i
      JOIN orders o ON o.id = i.order_id AND o.status IN ('open','paid')
      LEFT JOIN menu_items m ON m.id = i.item_id
      WHERE i.status = 'cooking'
      GROUP BY COALESCE(m.station, 'kitchen')
    `).all(),
    me: req.staff,
    role_permissions: getRolePermissions(),
    // stored timestamps are server-local wall time; the client needs this to show shop time.
    // The offset comes from SQLite itself, because SQLite is what stamped the rows.
    server_tz_offset_minutes: sqliteTimezone().offsetMinutes ?? -new Date().getTimezoneOffset(),
    demo: isDemo()
  });
});


settingsRouter.get('/api/customers', (req, res) => {
  const { limit, offset } = pageParams(req, { limit: 200, max: 1000 });
  const needle = String(req.query.q || '').trim();
  const tier = String(req.query.tier || '').trim();
  const where = ['(name LIKE ? OR phone LIKE ?)'];
  const args = [`%${needle}%`, `%${needle}%`];
  if (tier && tier !== 'all') { where.push("COALESCE(NULLIF(tier, ''), 'normal') = ?"); args.push(tier); }
  const clause = where.join(' AND ');
  const total = db.prepare(`SELECT COUNT(*) AS c FROM customers WHERE ${clause}`).get(...args).c;
  /* bill_count and open_credits drive the delete button: the list is the only place a member is
     managed, and a server-side refusal without a visible reason reads like a broken app. */
  const rows = db.prepare(`
    SELECT c.*,
      (SELECT COUNT(*) FROM orders o WHERE o.customer_id = c.id) AS bill_count,
      (SELECT COUNT(*) FROM credits cr WHERE cr.customer_id = c.id AND cr.settled_at IS NULL) AS open_credits
    FROM customers c WHERE ${clause} ORDER BY c.id DESC LIMIT ? OFFSET ?`
  ).all(...args, limit, offset);
  sendPaged(res, rows, total);
});

settingsRouter.post('/api/customers', (req, res) => {
  const { name, phone = '', note = '' } = req.body || {};
  if (!name) return res.status(400).json({ error: 'အမည် ထည့်ပါ' });
  const r = db.prepare('INSERT INTO customers (name, phone, note) VALUES (?, ?, ?)').run(name, phone, note);
  res.json({ id: r.lastInsertRowid });
});

settingsRouter.patch('/api/customers/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'မတွေ့ပါ' });
  const b = req.body || {};
  db.prepare('UPDATE customers SET name=?, phone=?, points=?, tier=?, note=? WHERE id=?')
    .run(b.name ?? cur.name, b.phone ?? cur.phone, Math.round(Number(b.points ?? cur.points)), b.tier ?? cur.tier, b.note ?? cur.note, cur.id);
  res.json({ ok: true });
});

/* A member is a ledger key, not a card: bills point at it and the credit ledger inner-joins
   customers, so deleting one with a history would silently hide an outstanding debt. */
settingsRouter.delete('/api/customers/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM customers WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'မတွေ့ပါ' });
  const bills = db.prepare('SELECT COUNT(*) AS c FROM orders WHERE customer_id = ?').get(cur.id).c;
  if (bills) return res.status(409).json({ error: `ဒီအဖွဲ့ဝင်တွင် ဘီလ် ${bills} ခု ရှိနေသေး၍ မဖျက်နိုင်ပါ` });
  const debt = db.prepare('SELECT COUNT(*) AS c FROM credits WHERE customer_id = ? AND settled_at IS NULL').get(cur.id).c;
  if (debt) return res.status(409).json({ error: 'အကြွေး ကျန်နေသေး၍ မဖျက်နိုင်ပါ' });
  db.prepare('DELETE FROM customers WHERE id = ?').run(cur.id);
  logAudit({
    action: 'customer_delete', itemName: cur.name, reason: 'အဖွဲ့ဝင် ဖျက်',
    reasonKey: RQ.MEMBER_DELETED, staff: req.staff
  });
  res.json({ ok: true });
});

/* ---------------- staff ---------------- */
settingsRouter.get('/api/staff', (req, res) => res.json(db.prepare('SELECT id, name, role, active FROM staff ORDER BY id').all()));

const VALID_ROLES = new Set(['owner', 'cashier', 'waiter']);
// The login keypad accepts exactly 4 digits, so a staff PIN must match that
// or the account can never be signed into from the POS screen.
const PIN_RE = /^\d{4}$/;
const PIN_ERR = 'PIN သည် ဂဏန်း ၄ လုံး ဖြစ်ရပါမည်';

function isDuplicatePin(rawPin, excludeStaffId = null) {
  const others = excludeStaffId
    ? db.prepare('SELECT id, pin FROM staff WHERE active = 1 AND id != ?').all(excludeStaffId)
    : db.prepare('SELECT id, pin FROM staff WHERE active = 1').all();
  return others.some(s => verifyPin(rawPin, s.pin));
}

settingsRouter.post('/api/staff', (req, res) => {
  const { name, pin, role = 'cashier' } = req.body || {};
  const cleanName = String(name || '').trim();
  const cleanPin = String(pin || '').trim();
  if (!cleanName || !cleanPin) return res.status(400).json({ error: 'အမည်/PIN ထည့်ပါ' });
  if (!VALID_ROLES.has(role)) return res.status(400).json({ error: 'ရာထူး မမှန်ပါ' });
  if (!PIN_RE.test(cleanPin)) return res.status(400).json({ error: PIN_ERR });
  if (isDuplicatePin(cleanPin)) {
    return res.status(409).json({ error: 'ဒီ PIN ကို အခြားဝန်ထမ်း အသုံးပြုနေပါသည်' });
  }
  const r = db.prepare('INSERT INTO staff (name, pin, role) VALUES (?, ?, ?)').run(cleanName, hashPin(cleanPin), role);
  logAudit({
    action: 'staff_edit', itemName: cleanName,
    reason: `ဝန်ထမ်း အသစ် ထည့် · ${ROLE_LABEL[role] || role}`,
    reasonKey: RQ.STAFF_CREATED, reasonArgs: { role: ROLE_LABEL[role] || role }, staff: req.staff
  });
  res.json({ id: r.lastInsertRowid });
});

settingsRouter.patch('/api/staff/:id', (req, res) => {
  const cur = db.prepare('SELECT * FROM staff WHERE id = ?').get(Number(req.params.id));
  if (!cur) return res.status(404).json({ error: 'မတွေ့ပါ' });
  const b = req.body || {};
  const nextRole = b.role ?? cur.role;
  if (!VALID_ROLES.has(nextRole)) return res.status(400).json({ error: 'ရာထူး မမှန်ပါ' });
  const pinChanged = b.pin != null && String(b.pin).trim() !== '';
  const cleanPin = pinChanged ? String(b.pin).trim() : '';
  if (pinChanged && !PIN_RE.test(cleanPin)) return res.status(400).json({ error: PIN_ERR });
  if (pinChanged && isDuplicatePin(cleanPin, cur.id)) {
    return res.status(409).json({ error: 'ဒီ PIN ကို အခြားဝန်ထမ်း အသုံးပြုနေပါသည်' });
  }
  const nextActive = (b.active ?? cur.active) ? 1 : 0;
  const nextName = b.name != null ? String(b.name).trim() || cur.name : cur.name;
  // Prevent locking the shop out of owner-only routes (/api/staff, /api/role-permissions, /api/backup).
  if (cur.role === 'owner' && cur.active && (nextRole !== 'owner' || !nextActive)) {
    const otherOwners = db.prepare("SELECT COUNT(*) AS c FROM staff WHERE role = 'owner' AND active = 1 AND id != ?").get(cur.id).c;
    if (otherOwners === 0) {
      return res.status(409).json({ error: 'နောက်ဆုံး ဆိုင်ရှင် အကောင့်ကို ပိတ်၍ သို့မဟုတ် ရာထူးလျှော့၍ မရပါ' });
    }
  }
  db.prepare('UPDATE staff SET name=?, pin=?, role=?, active=? WHERE id=?')
    .run(nextName,
      pinChanged ? hashPin(cleanPin) : cur.pin,
      nextRole, nextActive, cur.id);
  if (pinChanged || !nextActive) {
    db.prepare('DELETE FROM sessions WHERE staff_id = ?').run(cur.id);
  }
  const changes = [];
  if (nextName !== cur.name) changes.push('အမည် ပြောင်း');
  if (nextRole !== cur.role) {
    changes.push({ tpl: 'ရာထူး {from} → {to}', from: ROLE_LABEL[cur.role] || cur.role, to: ROLE_LABEL[nextRole] || nextRole });
  }
  if (nextActive !== (cur.active ? 1 : 0)) changes.push(nextActive ? 'အကောင့် ပြန်ဖွင့်' : 'အကောင့် ပိတ်');
  if (pinChanged) changes.push('PIN ပြန်သတ်မှတ်');
  if (changes.length) {
    logAudit({
      action: 'staff_edit', itemName: nextName, reason: changesProse(changes),
      reasonKey: RQ.STAFF_CHANGED, reasonArgs: { changes }, staff: req.staff
    });
  }
  res.json({ ok: true });
});


const BACKUP_DIR = process.env.POS_BACKUP_DIR
  ? path.resolve(process.env.POS_BACKUP_DIR)
  : path.resolve(process.cwd(), 'backups');
const BACKUP_KEEP = 30;
const backupState = { lastOkAt: null, lastError: '', lastErrorAt: null };

function ensureBackupDir() {
  if (!fs.existsSync(BACKUP_DIR)) fs.mkdirSync(BACKUP_DIR, { recursive: true });
}
try { ensureBackupDir(); } catch (e) { console.error('Backup dir init failed:', e.message); }

// Move a verified snapshot into BACKUP_DIR atomically, even across filesystems (EXDEV).
// Always cleans up the source snapshot so DATA_DIR never fills with leaked temp files.
function moveSnapshotSafely(snap, dest) {
  ensureBackupDir();
  try {
    fs.renameSync(snap, dest);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    const tmp = `${dest}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
    try {
      fs.copyFileSync(snap, tmp);
      fs.renameSync(tmp, dest);
    } catch (copyErr) {
      try { fs.rmSync(tmp, { force: true }); } catch {}
      throw copyErr;
    } finally {
      removeSnapshot(snap);
    }
  } finally {
    if (fs.existsSync(snap)) removeSnapshot(snap);
  }
}

function backupStatusPayload() {
  let files = [];
  try {
    if (fs.existsSync(BACKUP_DIR)) {
      files = fs.readdirSync(BACKUP_DIR)
        .filter(f => /^pos-\d{4}-\d{2}-\d{2}\.db$/.test(f))
        .sort()
        .map(name => {
          const st = fs.statSync(path.join(BACKUP_DIR, name));
          return { name, size: st.size, mtime: st.mtime.toISOString() };
        });
    }
  } catch {}
  const latest = files.length ? files[files.length - 1] : null;
  return {
    ok: !backupState.lastError,
    lastOkAt: backupState.lastOkAt,
    lastError: backupState.lastError,
    lastErrorAt: backupState.lastErrorAt,
    count: files.length,
    latestFile: latest?.name || '',
    latestSize: latest?.size || 0,
    latestMtime: latest?.mtime || null
  };
}

settingsRouter.get('/api/backup/status', (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ဆိုင်ရှင်သာ ကြည့်ရှုနိုင်ပါသည်' });
  res.json(backupStatusPayload());
});

settingsRouter.get('/api/backup', (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ဆိုင်ရှင်သာ ရယူနိုင်ပါသည်' });
  let snap;
  try {
    snap = createSnapshot('dl');
  } catch (e) {
    return res.status(500).json({ error: `Backup မဖန်တီးနိုင်ပါ — ${e.message}` });
  }
  logAudit({
    action: 'settings_edit',
    itemName: 'ဒေတာ Backup',
    reason: 'Backup ဖိုင် ဒေါင်းလုဒ်ရယူ',
    staff: req.staff
  });
  const cleanup = () => removeSnapshot(snap);
  // a full sales export must never sit in a shared till PC or a proxy cache
  res.setHeader('Cache-Control', 'no-store');
  res.once('finish', cleanup);
  res.once('close', cleanup);
  res.download(snap, `pos-backup-${ymdLocal()}.db`, (err) => {
    if (err && !res.headersSent) res.status(500).json({ error: `Backup မပို့နိုင်ပါ — ${err.message}` });
    cleanup();
  });
});

function dailyBackup() {
  let snap;
  try {
    const file = path.join(BACKUP_DIR, `pos-${ymdLocal()}.db`);
    // one file per day, but refreshed on every tick: writing only once left the whole
    // trading day unprotected if the till PC died before the next day's first tick.
    snap = createSnapshot('daily');
    moveSnapshotSafely(snap, file);
    snap = null;
    backupState.lastOkAt = new Date().toISOString();
    backupState.lastError = '';
    backupState.lastErrorAt = null;
    const old = fs.readdirSync(BACKUP_DIR)
      .filter(f => /^pos-\d{4}-\d{2}-\d{2}\.db$/.test(f))
      .sort()
      .slice(0, -BACKUP_KEEP);
    for (const f of old) {
      try { fs.unlinkSync(path.join(BACKUP_DIR, f)); } catch {}
    }
  } catch (e) {
    removeSnapshot(snap);
    backupState.lastError = String(e?.message || e);
    backupState.lastErrorAt = new Date().toISOString();
    console.error('Backup failed:', e.message);
  }
}
dailyBackup();
setInterval(dailyBackup, 60 * 60 * 1000).unref?.();


/* `raster` is an optional base64 ESC/POS image rendered in the browser. Network mode
   sends it instead of the text bytes so Burmese prints (see HANDOFF §5.15); Windows
   mode ignores it because the OS driver already has Myanmar fonts. */
settingsRouter.post('/api/print/receipt/:id', async (req, res) => {
  try {
    await runPrinter(buildReceiptText(Number(req.params.id)), req.body?.raster);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

settingsRouter.post('/api/print/kitchen/:id', async (req, res) => {
  try {
    const station = resolveStation(req.body?.station) || 'kitchen';
    await runPrinter(buildKitchenText(Number(req.params.id), station), req.body?.raster);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

settingsRouter.post('/api/print/test', async (req, res) => {
  try {
    await runPrinter(buildSampleReceiptText(withTestOptions(getSettings(), req.body?.options)), req.body?.raster);
    res.json({ ok: true });
  } catch (e) { res.status(400).json({ error: e.message }); }
});

/* Bluetooth printing happens in the browser (Web Bluetooth), so the server
   only hands over the print text — the client sends it over BLE itself. */
settingsRouter.get('/api/print/receipt/:id', (req, res) => {
  try { res.json({ text: buildReceiptText(Number(req.params.id)) }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

settingsRouter.get('/api/print/kitchen/:id', (req, res) => {
  try { res.json({ text: buildKitchenText(Number(req.params.id), resolveStation(req.query.station) || 'kitchen') }); }
  catch (e) { res.status(400).json({ error: e.message }); }
});

settingsRouter.get('/api/print/test', (req, res) => {
  res.json({ text: buildSampleReceiptText(withTestOptions(getSettings(), req.query)) });
});


const ALLOWED_SETTING_KEYS = new Set([
  'shop_name', 'shop_name_en', 'address', 'phone', 'currency', 'logo_url', 'theme_color', 'pwa_icon_version',
  'tax_rate', 'service_rate', 'max_discount_pct', 'reorder_cover_days', 'points_per_1000', 'point_value',
  'printer_mode', 'printer_host', 'printer_port', 'printer_name', 'footer', 'header',
  'receipt_printer_width', 'receipt_template', 'receipt_show_table', 'receipt_show_staff',
  'receipt_show_customer', 'receipt_show_tax', 'receipt_show_payments', 'receipt_show_logo',
  'receipt_show_phone', 'receipt_font_size', 'receipt_line_spacing', 'receipt_text_darkness',
  'receipt_feed_lines', 'receipt_tagline', 'receipt_header_title', 'receipt_auto_print',
  'receipt_alcohol_note'
]);

settingsRouter.get('/api/settings', (req, res) => res.json(getSettings()));
settingsRouter.patch('/api/settings', (req, res) => {
  const prev = getSettings();
  const raw = req.body || {};
  const body = {};
  for (const [k, v] of Object.entries(raw)) {
    if (ALLOWED_SETTING_KEYS.has(k) && v !== undefined) body[k] = v;
  }
  setSettings(body);
  broadcast('settings');
  const keys = Object.keys(body).filter((k) => String(prev[k] ?? '') !== String(body[k] ?? ''));
  if (keys.length) {
    const printerKeys = keys.filter((k) => /^(receipt|printer)_/.test(k));
    const grouped = printerKeys.length >= 3;
    const names = grouped ? ['ပရင့်တာ ဆက်တင်များ'] : [];
    let rest = 0;
    for (const k of keys) {
      if (grouped && printerKeys.includes(k)) continue;
      if (SETTING_LABEL[k]) names.push(SETTING_LABEL[k]);
      else rest++;
    }
    logAudit({
      action: 'settings_edit', itemName: 'ဆက်တင်',
      reason: [...names, rest > 0 ? `အခြား ${rest} ခု` : ''].filter(Boolean).join(' · '),
      reasonKey: RQ.SETTINGS_CHANGED, reasonArgs: { names, rest },
      staff: req.staff
    });
  }
  res.json({ ok: true });
});

/* ---------------- stations & units ---------------- */
settingsRouter.post('/api/stations', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'ဌာနအမည် ထည့်ပါ' });
  const low = name.toLowerCase();
  const exists = getStations().some(st =>
    [st.value, st.label, st.label_en].filter(Boolean).some(v => String(v).toLowerCase() === low)
  );
  if (exists) return res.status(409).json({ error: 'ဒီဌာန ရှိပြီးသားပါ' });
  const custom = readSettingsList('custom_stations');
  custom.push({ value: name, label: name });
  saveSettingsList('custom_stations', custom);
  broadcast('settings');
  res.json({ value: name, label: name });
});

settingsRouter.post('/api/menu-units', (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return res.status(400).json({ error: 'ယူနစ်အမည် ထည့်ပါ' });
  if (getUnits().some(u => u.toLowerCase() === name.toLowerCase())) {
    return res.status(409).json({ error: 'ဒီယူနစ် ရှိပြီးသားပါ' });
  }
  const custom = readSettingsList('custom_units');
  custom.push(name);
  saveSettingsList('custom_units', custom);
  broadcast('settings');
  res.json({ value: name });
});


/* ---------------- role permissions (owner-only) ---------------- */
settingsRouter.get('/api/role-permissions', (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ဆိုင်ရှင်သာ ကြည့်ရှုနိုင်ပါသည်' });
  res.json({
    modules: PERMISSION_MODULES,
    defaults: DEFAULT_ROLE_PERMISSIONS,
    permissions: getRolePermissions()
  });
});

settingsRouter.put('/api/role-permissions', (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ဆိုင်ရှင်သာ ပြင်ဆင်နိုင်ပါသည်' });
  const body = req.body || {};
  const saved = saveRolePermissions(body.permissions || body);
  broadcast('settings');
  logAudit({
    action: 'settings_edit',
    itemName: 'ရာထူး ခွင့်ပြုချက်များ',
    reason: 'ရာထူး ခွင့်ပြုချက်များ ပြင်ဆင်ပြီး',
    reasonKey: RQ.ROLE_PERMS_UPDATED,
    staff: req.staff
  });
  res.json({ ok: true, permissions: saved });
});

settingsRouter.post('/api/role-permissions/reset', (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ဆိုင်ရှင်သာ ပြင်ဆင်နိုင်ပါသည်' });
  const saved = resetRolePermissions();
  broadcast('settings');
  logAudit({
    action: 'settings_edit',
    itemName: 'ရာထူး ခွင့်ပြုချက်များ',
    reason: 'ရာထူး ခွင့်ပြုချက်များ မူလအတိုင်း ပြန်ဆင့်',
    reasonKey: RQ.ROLE_PERMS_RESET,
    staff: req.staff
  });
  res.json({ ok: true, permissions: saved });
});

/* ---------------- reset test data (owner-only, auto-backup first) ---------------- */
// Child rows before parent rows to satisfy foreign keys (aligned with scripts/purge-demo.mjs).
const RESET_GROUPS = [
  {
    key: 'sales',
    tables: ['order_item_modifiers', 'order_items', 'payments', 'credit_payments', 'credits', 'orders', 'shifts', 'reservations']
  },
  {
    key: 'purchasing',
    tables: ['grn_items', 'po_items', 'goods_receipts', 'purchase_orders', 'stock_count_items', 'stock_counts', 'supplier_ledger', 'stock_moves']
  },
  {
    key: 'suppliers',
    tables: ['suppliers']
  },
  {
    key: 'customers',
    tables: ['customers']
  },
  {
    key: 'expenses_logs',
    tables: ['expenses', 'audit_logs']
  }
];
const RESET_KEEP_TABLES = ['categories', 'menu_items', 'inventory_items', 'recipe_items', 'tables', 'staff'];

function existingTableSet() {
  return new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map(r => r.name)
  );
}

function resetPreviewCounts() {
  const present = existingTableSet();
  const countTable = (t) => (present.has(t) ? db.prepare(`SELECT COUNT(*) AS c FROM "${t}"`).get().c : 0);
  const groups = {};
  let totalRows = 0;
  for (const g of RESET_GROUPS) {
    const tables = {};
    let groupTotal = 0;
    for (const t of g.tables) {
      if (!present.has(t)) continue;
      const c = countTable(t);
      tables[t] = c;
      groupTotal += c;
    }
    groups[g.key] = { total: groupTotal, tables };
    totalRows += groupTotal;
  }
  const keep = {};
  for (const t of RESET_KEEP_TABLES) keep[t] = countTable(t);
  return { groups, totalRows, keep };
}

settingsRouter.get('/api/reset-test-data/preview', (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ဆိုင်ရှင်သာ ကြည့်ရှုနိုင်ပါသည်' });
  res.json(resetPreviewCounts());
});

settingsRouter.post('/api/reset-test-data', async (req, res) => {
  if (req.staff?.role !== 'owner') return res.status(403).json({ error: 'ဆိုင်ရှင်သာ လုပ်ဆောင်နိုင်ပါသည်' });
  const confirmText = String(req.body?.confirmText || '').trim().toUpperCase();
  if (confirmText !== 'RESET') {
    return res.status(400).json({ error: 'အတည်ပြုရန် RESET ဟု တိကျစွာ ရိုက်ထည့်ပါ' });
  }
  const ownerPin = String(req.body?.ownerPin || '').trim();
  const ownerRow = db.prepare("SELECT id, pin FROM staff WHERE id = ? AND role = 'owner' AND active = 1").get(req.staff.id);
  const pinOk = ownerRow ? await verifyPinAsync(ownerPin, ownerRow.pin) : false;
  if (!pinOk) {
    return res.status(403).json({ error: 'ဆိုင်ရှင် PIN မှားနေပါသည်' });
  }

  // Always write & verify a standalone SQLite snapshot before deleting a single row.
  const now = new Date();
  const hms = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`;
  const backupName = `pos-pre-reset-${ymdLocal(now)}-${hms}.db`;
  const backupFile = path.join(BACKUP_DIR, backupName);
  let snap;
  try {
    snap = createSnapshot('pre-reset');
    moveSnapshotSafely(snap, backupFile);
    snap = null;
  } catch (e) {
    removeSnapshot(snap);
    return res.status(500).json({ error: `Backup မဖန်တီးနိုင်၍ ဒေတာ မဖျက်ပါ — ${e.message}` });
  }

  const present = existingTableSet();
  const currentTokenHash = sha256(bearer(req));
  const deleted = {};
  let totalDeleted = 0;

  db.exec('BEGIN');
  try {
    for (const g of RESET_GROUPS) {
      for (const t of g.tables) {
        if (!present.has(t)) continue;
        const n = db.prepare(`DELETE FROM "${t}"`).run().changes;
        deleted[t] = n;
        totalDeleted += n;
      }
    }
    // Log out all other test devices while keeping the active owner session logged in.
    if (present.has('sessions')) {
      deleted.sessions = db.prepare('DELETE FROM sessions WHERE token_hash != ?').run(currentTokenHash).changes;
    }
    logAudit({
      action: 'settings_edit',
      itemName: 'စမ်းသပ်ဒေတာ ရှင်းလင်းခြင်း',
      amount: totalDeleted,
      reason: `စမ်းသပ်ဒေတာ ${totalDeleted} ကြောင်း ရှင်းပြီး · Backup: ${backupName}`,
      staff: req.staff
    });
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: `ဒေတာ ရှင်းလင်းမှု မအောင်မြင်ပါ — ${e.message}` });
  }

  for (const ch of ['orders', 'tables', 'kitchen', 'credits', 'shifts', 'expenses', 'inventory', 'purchasing', 'suppliers', 'settings']) {
    broadcast(ch);
  }
  res.json({ ok: true, totalDeleted, deleted, backupFile: backupName });
});
