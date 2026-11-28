-- ============================================
-- TRIGGER 1: auto-update updated_at on every update
-- ============================================
CREATE OR REPLACE FUNCTION fn_update_timestamp()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Attach to all tables that have updated_at
CREATE TRIGGER trg_owner_updated_at
    BEFORE UPDATE ON owner
    FOR EACH ROW EXECUTE FUNCTION fn_update_timestamp();

CREATE TRIGGER trg_account_updated_at
    BEFORE UPDATE ON account
    FOR EACH ROW EXECUTE FUNCTION fn_update_timestamp();

CREATE TRIGGER trg_movement_updated_at
    BEFORE UPDATE ON movement
    FOR EACH ROW EXECUTE FUNCTION fn_update_timestamp();

CREATE TRIGGER trg_movement_detail_updated_at
    BEFORE UPDATE ON movement_detail
    FOR EACH ROW EXECUTE FUNCTION fn_update_timestamp();

CREATE TRIGGER trg_loan_updated_at
    BEFORE UPDATE ON loan
    FOR EACH ROW EXECUTE FUNCTION fn_update_timestamp();

CREATE TRIGGER trg_loan_repayment_updated_at
    BEFORE UPDATE ON loan_repayment
    FOR EACH ROW EXECUTE FUNCTION fn_update_timestamp();

-- ============================================
-- TRIGGER 2: auto-set deleted_at on soft delete
-- ============================================
CREATE OR REPLACE FUNCTION fn_soft_delete_timestamp()
RETURNS TRIGGER AS $$
BEGIN
    IF NEW.is_deleted = TRUE AND OLD.is_deleted = FALSE THEN
        NEW.deleted_at = NOW();
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Attach to all tables with soft delete
CREATE TRIGGER trg_owner_soft_delete
    BEFORE UPDATE ON owner
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_timestamp();

CREATE TRIGGER trg_movement_soft_delete
    BEFORE UPDATE ON movement
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_timestamp();

CREATE TRIGGER trg_movement_detail_soft_delete
    BEFORE UPDATE ON movement_detail
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_timestamp();

CREATE TRIGGER trg_loan_soft_delete
    BEFORE UPDATE ON loan
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_timestamp();

CREATE TRIGGER trg_loan_repayment_soft_delete
    BEFORE UPDATE ON loan_repayment
    FOR EACH ROW EXECUTE FUNCTION fn_soft_delete_timestamp();

-- ============================================
-- TRIGGER 3: validate amount sign vs category type
-- (now on movement_detail, not movement)
-- ============================================
CREATE OR REPLACE FUNCTION fn_check_detail_amount()
RETURNS TRIGGER AS $$
DECLARE
    cat_type category_type;
BEGIN
    SELECT type INTO cat_type
    FROM category
    WHERE category_id = NEW.category_id;

    IF cat_type = 'income' AND NEW.amount <= 0 THEN
        RAISE EXCEPTION 'Income detail must have a positive amount';
    ELSIF cat_type = 'expense' AND NEW.amount >= 0 THEN
        RAISE EXCEPTION 'Expense detail must have a negative amount';
    ELSIF cat_type = 'transfer' AND NEW.amount = 0 THEN
        RAISE EXCEPTION 'Transfer detail cannot have a zero amount';
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_check_detail_amount
    BEFORE INSERT OR UPDATE ON movement_detail
    FOR EACH ROW EXECUTE FUNCTION fn_check_detail_amount();