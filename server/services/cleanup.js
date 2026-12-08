import { db } from '../db.js';
import { broadcast } from './sse.js';

const EMPTY_REASON = 'ဗလာ ဘီလ် — အလိုအလျောက် ပြန်လွှတ်ခြင်း';

/* Tapping a table opens a bill straight away, so a table nobody actually ordered at
   stays occupied with 0 ကျပ် for ever. Bills with no dish, left alone for a while,
   are handed back to the floor. Anything with a dish needs the normal void + reason. */
export function discardEmptyOrders({ olderThanMinutes = 30 } = {}) {
  const mins = Math.max(0, Math.round(Number(olderThanMinutes) || 0));
  const rows = db.prepare(`
    SELECT o.id FROM orders o
    WHERE o.status = 'open'
      AND o.opened_at <= datetime('now','localtime', ?)
      AND NOT EXISTS (
        SELECT 1 FROM order_items i WHERE i.order_id = o.id AND i.status != 'cancelled'
      )
  `).all(`-${mins} minutes`);
  if (!rows.length) return 0;
  const clear = db.prepare("UPDATE orders SET status='void', void_reason=?, closed_at=datetime('now','localtime') WHERE id=? AND status='open'");
  db.exec('BEGIN');
  try {
    for (const row of rows) clear.run(EMPTY_REASON, row.id);
    db.exec('COMMIT');
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
  broadcast('orders');
  broadcast('tables');
  return rows.length;
}

/* Logins accumulate one row per PIN entry; expired ones were only purged at
   server startup, so a long-running shop grows the sessions table for ever. */
export function purgeExpiredSessions() {
  return db.prepare("DELETE FROM sessions WHERE expires_at <= datetime('now','localtime')").run().changes;
}

export function startHousekeeping({ everyMs = 10 * 60 * 1000, olderThanMinutes = 30 } = {}) {
  const run = () => {
    try {
      const n = discardEmptyOrders({ olderThanMinutes });
      if (n) console.log(`[housekeeping] ဗလာ ဘီလ် ${n} ခုကို စားပွဲ ပြန်လွှတ်ပြီး`);
      const s = purgeExpiredSessions();
      if (s) console.log(`[housekeeping] session သက်တမ်းကုန် ${s} ခု ရှင်းပြီး`);
    } catch (e) {
      console.error('[housekeeping]', e.message);
    }
  };
  run();
  const timer = setInterval(run, everyMs);
  timer.unref?.();
  return timer;
}