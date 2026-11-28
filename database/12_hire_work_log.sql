-- ============================================
-- Work log for hires paid by task: how many tasks were done on a date, so what
-- is owed so far (rate * tasks - advances) is known before the final payment.
-- Advances can be given as a number of tasks (amount = rate * units).
-- The daily pay type (jornal) is dropped; no hire used it. Safe to re-run.
-- ============================================
CREATE TABLE IF NOT EXISTS hire_work (
    work_id     SERIAL PRIMARY KEY,
    hire_id     INTEGER NOT NULL REFERENCES hire(hire_id) ON DELETE CASCADE,
    units       DECIMAL(10,2) NOT NULL CHECK (units > 0),
    date        DATE NOT NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_work_hire ON hire_work (hire_id);

ALTER TABLE hire_advance ADD COLUMN IF NOT EXISTS units DECIMAL(10,2) CHECK (units > 0);

ALTER TABLE hire DROP CONSTRAINT IF EXISTS hire_pay_type_check;
ALTER TABLE hire ADD CONSTRAINT hire_pay_type_check CHECK (pay_type IN ('monthly', 'task'));
