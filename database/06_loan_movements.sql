-- ============================================
-- Link loans and repayments to the movements they generate,
-- so lending money and getting it back shows up in the balance.
-- Loans created before this migration keep NULL links. Safe to re-run.
-- ============================================
ALTER TABLE loan
    ADD COLUMN IF NOT EXISTS account_id  INTEGER REFERENCES account(account_id),
    ADD COLUMN IF NOT EXISTS movement_id INTEGER REFERENCES movement(movement_id);

ALTER TABLE loan_repayment
    ADD COLUMN IF NOT EXISTS movement_id INTEGER REFERENCES movement(movement_id);

CREATE INDEX IF NOT EXISTS idx_loan_movement      ON loan (movement_id);
CREATE INDEX IF NOT EXISTS idx_repayment_movement ON loan_repayment (movement_id);
