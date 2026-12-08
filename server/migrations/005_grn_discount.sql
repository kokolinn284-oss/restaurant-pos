-- 005 -- header discount on a goods receipt (DataPOS-style direct purchase entry)
-- Purely additive: an existing receipt simply reports discount = 0.
ALTER TABLE goods_receipts ADD COLUMN discount INTEGER NOT NULL DEFAULT 0;
