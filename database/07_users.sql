-- ============================================
-- Users, sessions and per-user owner access.
-- 'admin' sees and edits everything; 'limited' only works with the owners
-- listed in app_user_owner (the API decides which endpoints it can use).
-- Users are managed with backend/manage_users.py. Safe to re-run.
-- ============================================
CREATE TABLE IF NOT EXISTS app_user (
    user_id         SERIAL PRIMARY KEY,
    username        VARCHAR(50) NOT NULL UNIQUE,
    password_hash   TEXT NOT NULL,
    role            VARCHAR(20) NOT NULL CHECK (role IN ('admin', 'limited')),
    failed_logins   INTEGER NOT NULL DEFAULT 0,
    locked_until    TIMESTAMP,
    created_at      TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS app_user_owner (
    user_id  INTEGER NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
    owner_id INTEGER NOT NULL REFERENCES owner(owner_id),
    PRIMARY KEY (user_id, owner_id)
);

-- Only a hash of the session token is stored, so a leaked table can't be used to log in
CREATE TABLE IF NOT EXISTS app_session (
    token_hash  TEXT PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES app_user(user_id) ON DELETE CASCADE,
    expires_at  TIMESTAMP NOT NULL,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_session_user ON app_session (user_id);
