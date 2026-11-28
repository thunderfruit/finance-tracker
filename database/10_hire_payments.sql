-- ============================================
-- Pay for each hire, and the movements its payments generate.
-- pay_type sets what rate is per: a month, a day's wage (jornal) or a task.
-- At the end, units (months, days or tasks) give earned = rate * units, and the
-- final payment is earned minus advances. Advances and the final payment each
-- create an expense movement in the hire's owner, category and account.
-- The NOT NULL columns need hire to be empty, which it is when this is applied
-- right after 09. Safe to re-run.
-- ============================================
ALTER TABLE hire
    ADD COLUMN IF NOT EXISTS owner_id          INTEGER NOT NULL REFERENCES owner(owner_id),
    ADD COLUMN IF NOT EXISTS account_id        INTEGER NOT NULL REFERENCES account(account_id),
    ADD COLUMN IF NOT EXISTS category_id       INTEGER NOT NULL REFERENCES category(category_id),
    ADD COLUMN IF NOT EXISTS pay_type          VARCHAR(10) NOT NULL CHECK (pay_type IN ('monthly', 'daily', 'task')),
    ADD COLUMN IF NOT EXISTS rate              DECIMAL(10,2) NOT NULL CHECK (rate > 0),
    ADD COLUMN IF NOT EXISTS final_units       DECIMAL(10,2) CHECK (final_units > 0),
    ADD COLUMN IF NOT EXISTS final_amount      DECIMAL(10,2) CHECK (final_amount >= 0),
    ADD COLUMN IF NOT EXISTS final_date        DATE,
    ADD COLUMN IF NOT EXISTS final_movement_id INTEGER REFERENCES movement(movement_id);

ALTER TABLE hire_advance
    ADD COLUMN IF NOT EXISTS movement_id INTEGER REFERENCES movement(movement_id);

CREATE INDEX IF NOT EXISTS idx_hire_final_movement ON hire (final_movement_id);
CREATE INDEX IF NOT EXISTS idx_advance_movement    ON hire_advance (movement_id);
