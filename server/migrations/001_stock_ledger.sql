-- 001 — stock ledger foundation
-- stock_moves becomes an append-only ledger: signed qty, running balance,
-- document reference, and a soft delete marker (rows are never removed).
ALTER TABLE stock_moves ADD COLUMN unit_cost REAL NOT NULL DEFAULT 0;
ALTER TABLE stock_moves ADD COLUMN balance_after REAL;
ALTER TABLE stock_moves ADD COLUMN ref_type TEXT NOT NULL DEFAULT '';
ALTER TABLE stock_moves ADD COLUMN ref_id INTEGER;
ALTER TABLE stock_moves ADD COLUMN deleted_at TEXT;
-- items are never hard deleted any more, so history survives
ALTER TABLE inventory_items ADD COLUMN deleted_at TEXT;
CREATE INDEX IF NOT EXISTS idx_stock_moves_created ON stock_moves(created_at);
CREATE INDEX IF NOT EXISTS idx_stock_moves_type ON stock_moves(type);
CREATE INDEX IF NOT EXISTS idx_stock_moves_ref ON stock_moves(ref_type, ref_id);
CREATE INDEX IF NOT EXISTS idx_inventory_deleted ON inventory_items(deleted_at);
