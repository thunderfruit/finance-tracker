-- Sub-categories (one level, same type, checked by the API) and movements marked for review
-- (movement.needs_review, set for movements created by limited users). Safe to re-run.
ALTER TABLE category ADD COLUMN IF NOT EXISTS parent_category_id INTEGER REFERENCES category(category_id);
ALTER TABLE category DROP CONSTRAINT IF EXISTS category_parent_check;
ALTER TABLE category ADD CONSTRAINT category_parent_check CHECK (parent_category_id <> category_id);
CREATE INDEX IF NOT EXISTS idx_category_parent ON category (parent_category_id);

ALTER TABLE movement ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_movement_needs_review ON movement (needs_review) WHERE needs_review;
