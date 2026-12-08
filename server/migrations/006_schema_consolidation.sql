-- 006 -- schema consolidation
-- The columns below were historically added by ensureColumn() calls in db.js,
-- outside the versioned migration system, so PRAGMA user_version never
-- reflected them. They now live here instead and the ensureColumn block is
-- removed.
--
-- Safety on every database shape:
--  - fresh database: the base CREATE TABLE statements in db.js already carry a
--    few of these columns (change_amount, client_ref, tendered), so those
--    ALTERs fail with "duplicate column name" — the runner tolerates that.
--  - upgraded database: ensureColumn already added them — same tolerated
--    duplicate. Databases older than the feature get a real ALTER.
-- Data-dependent unique indexes (orders.client_ref, orders.public_token,
-- orders.order_no) deliberately stay in db.js: creating them inside a migration
-- would abort server startup if an old database held duplicate rows.

ALTER TABLE order_items ADD COLUMN stock_deducted INTEGER NOT NULL DEFAULT 0;
ALTER TABLE order_items ADD COLUMN cancel_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE order_items ADD COLUMN cancelled_by INTEGER;
ALTER TABLE order_items ADD COLUMN cancelled_at TEXT;

ALTER TABLE orders ADD COLUMN promotion_id INTEGER;
ALTER TABLE orders ADD COLUMN points_used INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN points_amount INTEGER NOT NULL DEFAULT 0;
ALTER TABLE orders ADD COLUMN customer_name TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN customer_phone TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN source TEXT NOT NULL DEFAULT 'pos';
ALTER TABLE orders ADD COLUMN client_ref TEXT;
ALTER TABLE orders ADD COLUMN confirmed_at TEXT;
ALTER TABLE orders ADD COLUMN public_token TEXT DEFAULT '';
ALTER TABLE orders ADD COLUMN void_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE orders ADD COLUMN voided_by INTEGER;
ALTER TABLE orders ADD COLUMN change_amount INTEGER NOT NULL DEFAULT 0;

ALTER TABLE payments ADD COLUMN tendered INTEGER NOT NULL DEFAULT 0;

ALTER TABLE menu_items ADD COLUMN is_alcohol INTEGER NOT NULL DEFAULT 0;
ALTER TABLE menu_items ADD COLUMN station TEXT NOT NULL DEFAULT 'kitchen';
ALTER TABLE menu_items ADD COLUMN image TEXT NOT NULL DEFAULT '';
ALTER TABLE menu_items ADD COLUMN code TEXT NOT NULL DEFAULT '';

ALTER TABLE inventory_items ADD COLUMN sku TEXT NOT NULL DEFAULT '';

ALTER TABLE expenses ADD COLUMN spent_on TEXT NOT NULL DEFAULT '';
ALTER TABLE expenses ADD COLUMN method TEXT NOT NULL DEFAULT 'cash';
ALTER TABLE expenses ADD COLUMN vendor TEXT NOT NULL DEFAULT '';

-- audit_logs: same story — used to be created inline in db.js.
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  action TEXT NOT NULL,
  order_id INTEGER,
  order_no TEXT NOT NULL DEFAULT '',
  table_name TEXT NOT NULL DEFAULT '',
  item_name TEXT NOT NULL DEFAULT '',
  qty REAL NOT NULL DEFAULT 0,
  amount INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  staff_id INTEGER,
  staff_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);

-- Backfill: expense rows that predate the spent_on column get their own day.
UPDATE expenses SET spent_on = date(created_at) WHERE spent_on = '';
