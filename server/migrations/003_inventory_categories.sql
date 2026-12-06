-- 003 -- inventory categories (ဂိုဒေါင်း ပစ္စည် အမျိုးအစား ): a real lookup table so a
-- category can be created, renamed and deleted. inventory_items.category
-- stores the name (it already does), so a rename moves every item with it.
-- Purely additive: existing rows keep whatever text they already hold.

CREATE TABLE IF NOT EXISTS inventory_categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now','localtime'))
);
CREATE INDEX IF NOT EXISTS idx_inventory_categories_sort ON inventory_categories(sort, name);

-- Categories already typed into items become lookup rows, so nothing is lost.
INSERT OR IGNORE INTO inventory_categories (name)
  SELECT DISTINCT TRIM(category) FROM inventory_items
  WHERE category IS NOT NULL AND TRIM(category) <> '';

