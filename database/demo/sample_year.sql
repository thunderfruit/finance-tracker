-- ============================================
-- A full year of larger FICTITIOUS data (January to November 2026), for demos and screenshots.
-- Apply once, after test_data.sql, on a demo database only.
-- ============================================
INSERT INTO account (owner_id, name, type, description) VALUES
    (4, 'cuenta del hogar', 'debit', 'Cuenta de ejemplo'),
    (6, 'fondo de ahorro', 'investment', 'Cuenta de ejemplo');

-- (account, category, description, day, base amount, change per step); the step cycles so months differ
CREATE TEMP TABLE demo_row (account TEXT, category TEXT, description TEXT, day INT, base NUMERIC, step NUMERIC);
INSERT INTO demo_row VALUES
    ('cuenta principal', 'sueldo',                   'Sueldo',                 1, 12500,  350),
    ('cuenta principal', 'trabajos independientes',  'Proyecto web',          12,  3200,  900),
    ('inversiones',      'rendimientos',             'Intereses del fondo',   27,   620,  110),
    ('cuenta familiar',  'fondos administrados',     'Aporte familiar',        3,  4100,  300),
    ('cuenta principal', 'comida',                   'Mercado',                5,  1450,  160),
    ('cuenta del hogar', 'comida',                   'Supermercado',          18,   980,  120),
    ('cuenta principal', 'transporte',               'Combustible y taxis',    8,   640,   90),
    ('cuenta principal', 'suscripciones',            'Software y streaming',   9,   215,   15),
    ('cuenta principal', 'educacion',                'Cursos y libros',       14,   900,  260),
    ('cuenta del hogar', 'salud',                    'Consultas y farmacia',  16,   520,  210),
    ('cuenta principal', 'ropa',                     'Ropa',                  20,   380,  190),
    ('cuenta principal', 'entretenimiento',          'Salidas',               22,   760,  170),
    ('cuenta principal', 'telefono',                 'Plan movil',            10,   120,    5),
    ('cuenta del hogar', 'internet',                 'Internet',              11,   160,    0),
    ('cuenta del hogar', 'servicios',                'Luz, agua y gas',       15,   590,   60),
    ('cuenta familiar',  'salud',                    'Gastos medicos',        19,   850,  240),
    ('cuenta del hogar', 'sueldo',                   'Aporte al hogar',        2,  3800,  100);

DO $$
DECLARE r RECORD; m INT; n INT := 0; mov INT; cat RECORD; acc RECORD; amt NUMERIC;
BEGIN
    FOR m IN 1..11 LOOP
        FOR r IN SELECT * FROM demo_row LOOP
            n := n + 1;
            SELECT category_id, type INTO STRICT cat FROM category WHERE name = r.category;
            SELECT account_id, owner_id INTO STRICT acc FROM account WHERE name = r.account;
            amt := r.base + r.step * ((m * 3 + n) % 7) + m * r.step / 2;
            INSERT INTO movement (account_id, owner_id, description, date)
            VALUES (acc.account_id, acc.owner_id, r.description, make_date(2026, m, r.day)) RETURNING movement_id INTO mov;
            INSERT INTO movement_detail (movement_id, category_id, amount)
            VALUES (mov, cat.category_id, CASE WHEN cat.type = 'expense' THEN -amt ELSE amt END);
        END LOOP;
    END LOOP;
END $$;

INSERT INTO loan (owner_id, account_id, borrower_name, total_amount, date, description, status) VALUES
    (1, 1, 'persona de ejemplo b', 3500, '2026-03-10', 'Prestamo de prueba', 'partially_paid'),
    (1, 1, 'persona de ejemplo c', 1800, '2026-08-04', 'Prestamo de prueba', 'active');
INSERT INTO loan_repayment (loan_id, category_id, amount, date, description)
SELECT loan_id, (SELECT category_id FROM category WHERE name = 'prestamo devuelto'), 2100, '2026-09-15', 'Pago parcial'
FROM loan WHERE borrower_name = 'persona de ejemplo b';
