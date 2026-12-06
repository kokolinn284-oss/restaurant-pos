import { db } from '../db.js';

/* The owner's paper trail: every cancel, qty cut, refused price, void and reversed
   repayment lands here with who, what, how much and why. */
export function logAudit({ action, orderId, orderNo = '', tableName = '', itemName = '', qty = 0, amount = 0, reason = '', staff = null }) {
  db.prepare(`INSERT INTO audit_logs (action, order_id, order_no, table_name, item_name, qty, amount, reason, staff_id, staff_name)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(action, orderId ?? null, String(orderNo || ''), String(tableName || ''), String(itemName || ''),
      Number(qty) || 0, Math.round(Number(amount) || 0), String(reason || '').slice(0, 300),
      staff?.id ?? null, String(staff?.name || ''));
}
