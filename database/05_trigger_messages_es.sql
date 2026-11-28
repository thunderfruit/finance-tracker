-- ============================================
-- Amount-sign trigger with Spanish messages that name the category
-- (replaces the function from 02_triggers.sql; safe to re-run)
-- ============================================
CREATE OR REPLACE FUNCTION fn_check_detail_amount()
RETURNS TRIGGER AS $$
DECLARE
    cat_type category_type;
    cat_name VARCHAR(100);
BEGIN
    SELECT type, name INTO cat_type, cat_name
    FROM category
    WHERE category_id = NEW.category_id;

    IF cat_type = 'income' AND NEW.amount <= 0 THEN
        RAISE EXCEPTION 'La categoría "%" es de ingreso: el monto debe ser positivo', cat_name;
    ELSIF cat_type = 'expense' AND NEW.amount >= 0 THEN
        RAISE EXCEPTION 'La categoría "%" es de gasto: el monto debe ser negativo', cat_name;
    ELSIF cat_type = 'transfer' AND NEW.amount = 0 THEN
        RAISE EXCEPTION 'La categoría "%" es de transferencia: el monto no puede ser cero', cat_name;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
