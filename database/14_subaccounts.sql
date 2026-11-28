-- Sub-accounts: an account may sit inside another account of the same owner
-- (one level only, checked by the API). Safe to re-run.
ALTER TABLE account ADD COLUMN IF NOT EXISTS parent_account_id INTEGER REFERENCES account(account_id);
ALTER TABLE account DROP CONSTRAINT IF EXISTS account_parent_check;
ALTER TABLE account ADD CONSTRAINT account_parent_check CHECK (parent_account_id <> account_id);
CREATE INDEX IF NOT EXISTS idx_account_parent ON account (parent_account_id);
