-- 002 -- purchasing, stock count and the two-unit inventory model (Phase B/C)
-- Purely additive: new tables plus new columns with defaults, so an existing
-- database keeps every row and simply gains room. Money stays INTEGER MMK,
-- quantities are REAL with 3 decimals (roundQty).

-- ---------- suppliers ----------
CREATE TABLE IF NOT EXISTS suppliers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  contact_person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  address TEXT NOT NULL DEFAULT '',
  payment_terms TEXT NOT NULL DEFAULT '',   -- 'cash' | '15 ရက်' | '30 ရက်'
  note TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_suppliers_name ON suppliers(name COLLATE NOCASE);

-- ---------- inventory: Myanmar two-unit model + costing ----------
ALTER TABLE inventory_items ADD COLUMN purchase_unit TEXT NOT NULL DEFAULT '';   -- 'ပြည်'
ALTER TABLE inventory_items ADD COLUMN usage_unit TEXT NOT NULL DEFAULT '';      -- 'ကီလို'
ALTER TABLE inventory_items ADD COLUMN convert_factor REAL NOT NULL DEFAULT 1;   -- 1 ပြည် = 2.128 ကီလို
ALTER TABLE inventory_items ADD COLUMN avg_cost REAL NOT NULL DEFAULT 0;         -- moving average
ALTER TABLE inventory_items ADD COLUMN last_cost REAL NOT NULL DEFAULT 0;        -- last purchase price
ALTER TABLE inventory_items ADD COLUMN location TEXT NOT NULL DEFAULT '';        -- ရေခဲသေတ္တာ / ဘား / ဂိုဒေါင်
ALTER TABLE inventory_items ADD COLUMN barcode TEXT NOT NULL DEFAULT '';
ALTER TABLE inventory_items ADD COLUMN supplier_id INTEGER REFERENCES suppliers(id);

-- ---------- purchase orders ----------
CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  po_no TEXT NOT NULL,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  status TEXT NOT NULL DEFAULT 'draft',   -- draft|approved|ordered|partially_received|received|closed|cancelled
  order_date TEXT NOT NULL DEFAULT (date('now','localtime')),
  expected_date TEXT,
  subtotal INTEGER NOT NULL DEFAULT 0,
  discount INTEGER NOT NULL DEFAULT 0,
  total INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  approved_by INTEGER,
  approved_at TEXT,
  cancelled_reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  updated_at TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_purchase_orders_no ON purchase_orders(po_no);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_status ON purchase_orders(status);
CREATE INDEX IF NOT EXISTS idx_purchase_orders_supplier ON purchase_orders(supplier_id, order_date);

CREATE TABLE IF NOT EXISTS po_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  po_id INTEGER NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id),
  qty REAL NOT NULL DEFAULT 0,            -- in purchase_unit
  unit TEXT NOT NULL DEFAULT '',
  unit_cost INTEGER NOT NULL DEFAULT 0,   -- MMK per purchase_unit
  received_qty REAL NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_po_items_po ON po_items(po_id);
CREATE INDEX IF NOT EXISTS idx_po_items_item ON po_items(item_id);

-- ---------- goods receipt (GRN) ----------
CREATE TABLE IF NOT EXISTS goods_receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grn_no TEXT NOT NULL,
  po_id INTEGER REFERENCES purchase_orders(id),
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  received_at TEXT NOT NULL DEFAULT (datetime('now','localtime')),
  invoice_no TEXT NOT NULL DEFAULT '',
  invoice_total INTEGER NOT NULL DEFAULT 0,   -- supplier's bill, for the 3-way match
  paid_amount INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'posted',      -- draft|posted|void
  client_ref TEXT,                            -- offline draft idempotency
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_goods_receipts_no ON goods_receipts(grn_no);
CREATE UNIQUE INDEX IF NOT EXISTS idx_goods_receipts_client_ref ON goods_receipts(client_ref) WHERE client_ref IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_goods_receipts_supplier ON goods_receipts(supplier_id, received_at);
CREATE INDEX IF NOT EXISTS idx_goods_receipts_po ON goods_receipts(po_id);

CREATE TABLE IF NOT EXISTS grn_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  grn_id INTEGER NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
  po_item_id INTEGER REFERENCES po_items(id),
  item_id INTEGER NOT NULL REFERENCES inventory_items(id),
  qty REAL NOT NULL DEFAULT 0,            -- in purchase_unit
  unit TEXT NOT NULL DEFAULT '',
  unit_cost INTEGER NOT NULL DEFAULT 0,
  expiry_date TEXT,
  note TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_grn_items_grn ON grn_items(grn_id);
CREATE INDEX IF NOT EXISTS idx_grn_items_item ON grn_items(item_id);

-- ---------- supplier ledger (credits module pattern) ----------
CREATE TABLE IF NOT EXISTS supplier_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
  entry_type TEXT NOT NULL DEFAULT 'invoice',  -- invoice|payment|adjust|opening
  ref_type TEXT NOT NULL DEFAULT '',           -- grn|po|manual
  ref_id INTEGER,
  amount INTEGER NOT NULL DEFAULT 0,           -- + we owe more, - we paid
  method TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_supplier_ledger_supplier ON supplier_ledger(supplier_id, created_at);

-- ---------- stock count ----------
CREATE TABLE IF NOT EXISTS stock_counts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  count_no TEXT NOT NULL,
  counted_on TEXT NOT NULL DEFAULT (date('now','localtime')),
  status TEXT NOT NULL DEFAULT 'draft',   -- draft|counted|posted|void
  location TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  created_by INTEGER,
  posted_by INTEGER,
  posted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_stock_counts_no ON stock_counts(count_no);
CREATE INDEX IF NOT EXISTS idx_stock_counts_status ON stock_counts(status, counted_on);

CREATE TABLE IF NOT EXISTS stock_count_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  count_id INTEGER NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
  item_id INTEGER NOT NULL REFERENCES inventory_items(id),
  system_qty REAL NOT NULL DEFAULT 0,
  counted_qty REAL NOT NULL DEFAULT 0,
  diff_qty REAL NOT NULL DEFAULT 0,
  unit_cost INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_stock_count_items_count ON stock_count_items(count_id);

-- ---------- waste reasons + the reason field the ledger was missing ----------
CREATE TABLE IF NOT EXISTS waste_reasons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1
);
ALTER TABLE stock_moves ADD COLUMN reason TEXT NOT NULL DEFAULT '';

-- usage reports scan per item over a date window
CREATE INDEX IF NOT EXISTS idx_stock_moves_item_created ON stock_moves(item_id, created_at);
CREATE INDEX IF NOT EXISTS idx_stock_moves_ref_type ON stock_moves(ref_type, ref_id);

-- ---------- lookup data ----------
-- (row backfill for inventory_items lives in db.js, because the seeder runs
--  after migrations and would otherwise create items with empty unit/cost)
INSERT OR IGNORE INTO waste_reasons (name) VALUES ('ပျက်စီး/ပုပ်သိုး');
INSERT OR IGNORE INTO waste_reasons (name) VALUES ('ဖိတ်ကျ/အလေအလွင့်');
INSERT OR IGNORE INTO waste_reasons (name) VALUES ('ဟင်းချက် မှားချက်');
INSERT OR IGNORE INTO waste_reasons (name) VALUES ('သက်တမ်းလွန်');