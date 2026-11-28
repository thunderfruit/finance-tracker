-- ============================================
-- Each account belongs to an owner (who holds the money). A movement's owner is
-- still who or what the money is for, so it may differ from the account's owner.
-- Apply to a database without accounts, or assign owners before the NOT NULL. Safe to re-run.
-- ============================================
ALTER TABLE account ADD COLUMN IF NOT EXISTS owner_id INTEGER REFERENCES owner(owner_id);

ALTER TABLE account ALTER COLUMN owner_id SET NOT NULL;

CREATE INDEX IF NOT EXISTS idx_account_owner ON account (owner_id);

-- An account was once inserted with an explicit id, leaving the id counter behind;
-- the next new account would clash with it
SELECT setval('account_account_id_seq', COALESCE(MAX(account_id), 1), MAX(account_id) IS NOT NULL) FROM account;
