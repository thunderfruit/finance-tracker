-- ============================================
-- A type for each worker (cocinera, peón, ...) and free notes on each hire.
-- Both optional. Safe to re-run.
-- ============================================
ALTER TABLE worker ADD COLUMN IF NOT EXISTS type VARCHAR(50);
ALTER TABLE hire   ADD COLUMN IF NOT EXISTS notes TEXT;
