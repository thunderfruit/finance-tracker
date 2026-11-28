-- ============================================
-- Indexes for the most common queries
-- (safe to run on an existing database)
-- ============================================

-- Movement listing / dashboard filters
CREATE INDEX IF NOT EXISTS idx_movement_date       ON movement (date DESC) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_movement_owner      ON movement (owner_id)  WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_movement_period     ON movement (period_id) WHERE is_deleted = FALSE;

-- Joins from movement to its details and items
CREATE INDEX IF NOT EXISTS idx_detail_movement     ON movement_detail (movement_id) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_detail_category     ON movement_detail (category_id) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_purchase_item_detail ON purchase_item (detail_id);

-- Loans
CREATE INDEX IF NOT EXISTS idx_repayment_loan      ON loan_repayment (loan_id) WHERE is_deleted = FALSE;
