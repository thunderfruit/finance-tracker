-- ============================================
-- Workers and their hires. A worker is a person, stored once; a hire is one
-- job in one period (the same worker can be hired again in other periods or
-- for other work). Salary advances belong to a hire and are only recorded
-- here; they do not create movements. Safe to re-run.
-- ============================================
CREATE TABLE IF NOT EXISTS worker (
    worker_id   SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL UNIQUE,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hire (
    hire_id     SERIAL PRIMARY KEY,
    worker_id   INTEGER NOT NULL REFERENCES worker(worker_id),
    period_id   INTEGER NOT NULL REFERENCES period(period_id),
    description VARCHAR(100),
    start_date  DATE NOT NULL,
    end_date    DATE CHECK (end_date >= start_date),
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hire_advance (
    advance_id  SERIAL PRIMARY KEY,
    hire_id     INTEGER NOT NULL REFERENCES hire(hire_id) ON DELETE CASCADE,
    amount      DECIMAL(10,2) NOT NULL CHECK (amount > 0),
    date        DATE NOT NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_hire_worker  ON hire (worker_id);
CREATE INDEX IF NOT EXISTS idx_hire_period  ON hire (period_id);
CREATE INDEX IF NOT EXISTS idx_advance_hire ON hire_advance (hire_id);
