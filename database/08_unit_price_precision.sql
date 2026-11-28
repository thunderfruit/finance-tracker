-- ============================================
-- Unit prices with 4 decimals, so cheap items bought in bulk
-- (1000 nails for S/ 4 = 0.004 each) don't round to zero.
-- Totals stay at 2 decimals. Safe to re-run.
-- ============================================
ALTER TABLE purchase_item ALTER COLUMN unit_price TYPE DECIMAL(12,4);
