-- 004 -- inventory_units: units become a managed lookup instead of free text.
-- inventory_items.unit / purchase_unit / usage_unit keep the unit *name*, so
-- renaming a unit here moves every row with it.

CREATE TABLE IF NOT EXISTS inventory_units (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  short TEXT NOT NULL DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_inventory_units_sort ON inventory_units(sort, name);

INSERT OR IGNORE INTO inventory_units (name, short, sort) VALUES
  ('ကီလို', 'kg', 10),
  ('ဂရမ်', 'g', 20),
  ('ပြည်', 'ပြည်', 30),
  ('စည်', 'စည်', 40),
  ('လီတာ', 'L', 50),
  ('ဘူး', 'ဘူး', 60),
  ('ပုလင်း', 'ပုလင်း', 70),
  ('ခွက်', 'ခွက်', 80),
  ('ကရား', 'ကရား', 90),
  ('ထုပ်', 'ထုပ်', 100),
  ('ဒါဇင်', 'dz', 110),
  ('ဥ', 'ဥ', 120);

-- Everything already typed on an item becomes a managed unit too.
INSERT OR IGNORE INTO inventory_units (name, sort) SELECT DISTINCT TRIM(unit), 200 FROM inventory_items WHERE TRIM(unit) <> '';
INSERT OR IGNORE INTO inventory_units (name, sort) SELECT DISTINCT TRIM(purchase_unit), 200 FROM inventory_items WHERE TRIM(purchase_unit) <> '';
INSERT OR IGNORE INTO inventory_units (name, sort) SELECT DISTINCT TRIM(usage_unit), 200 FROM inventory_items WHERE TRIM(usage_unit) <> '';
