-- ============================================
-- Demo data (FICTIONAL, for testing only)
-- Insertion order matters: the movements below reference generated IDs.
-- ============================================

-- Owners
INSERT INTO owner (name, description) VALUES
('personal', 'Ingresos y gastos personales'),
('familiar a', 'Dinero administrado para un familiar'),
('familiar b', 'Dinero administrado para otro familiar'),
('hogar', 'Gastos compartidos de la casa'),
('proyecto', 'Proyecto personal de ejemplo'),
('ahorro', 'Fondo de ahorro de ejemplo');

-- Periods
INSERT INTO period (name, start_date, end_date, description) VALUES
('trimestre 2026-q2', '2026-04-01', '2026-06-30', 'Segundo trimestre de 2026'),
('viaje de ejemplo', '2026-05-01', '2026-05-15', 'Período de ejemplo para agrupar gastos');

-- Accounts
INSERT INTO account (owner_id, name, description, type) VALUES
(1, 'cuenta principal', 'Cuenta de débito de ejemplo', 'debit'),
(1, 'inversiones', 'Cuenta de inversión de ejemplo', 'investment'),
(2, 'cuenta familiar', 'Cuenta de ejemplo de otro propietario', 'debit');

-- Categories (IDs 1-17, referenced below)
INSERT INTO category (name, description, type) VALUES
('sueldo', 'Sueldo o ingreso mensual', 'income'),                       -- 1
('trabajos independientes', 'Ingresos por proyectos', 'income'),        -- 2
('rendimientos', 'Ganancias de inversiones', 'income'),                 -- 3
('fondos administrados', 'Dinero recibido para administrar', 'income'), -- 4
('comida', 'Mercado y restaurantes', 'expense'),                        -- 5
('transporte', 'Pasajes, taxi, mantenimiento', 'expense'),              -- 6
('suscripciones', 'Streaming, software, herramientas', 'expense'),      -- 7
('educacion', 'Cursos, libros, materiales', 'expense'),                 -- 8
('salud', 'Consultas y farmacia', 'expense'),                           -- 9
('ropa', 'Ropa y accesorios', 'expense'),                               -- 10
('entretenimiento', 'Ocio y salidas', 'expense'),                       -- 11
('telefono', 'Plan móvil', 'expense'),                                  -- 12
('internet', 'Internet del hogar', 'expense'),                          -- 13
('servicios', 'Luz, agua, gas', 'expense'),                             -- 14
('prestamo otorgado', 'Dinero prestado a terceros', 'expense'),         -- 15
('prestamo devuelto', 'Pagos recibidos de préstamos', 'income'),        -- 16
('transferencia interna', 'Movimiento entre cuentas propias', 'transfer'); -- 17

-- Catalog items
INSERT INTO catalog_item (category_id, name, unit) VALUES
(5, 'tomate', 'kg'),
(5, 'arroz', 'kg'),
(5, 'pollo', 'kg');

-- Demo movement: salary
INSERT INTO movement (account_id, owner_id, description, date)
VALUES (1, 1, 'Sueldo de ejemplo', '2026-06-01');

INSERT INTO movement_detail (movement_id, category_id, description, amount)
VALUES (1, 1, 'Sueldo de junio', 2000.00);

-- Demo movement: market purchase with items
INSERT INTO movement (account_id, owner_id, description, date)
VALUES (1, 1, 'Compras en el mercado', '2026-06-05');

INSERT INTO movement_detail (movement_id, category_id, description, amount)
VALUES (2, 5, 'Víveres', -85.30);

INSERT INTO purchase_item (detail_id, catalog_item_id, name, quantity, unit, unit_price, total)
VALUES (2, 1, 'Tomate', 2.000, 'kg', 3.50, 7.00);

-- Demo movement: transfer between accounts
INSERT INTO movement (account_id, owner_id, description, date, transfer_group_id)
VALUES (1, 1, 'Transferencia a inversiones', '2026-06-10', gen_random_uuid());

INSERT INTO movement (account_id, owner_id, description, date, transfer_group_id)
VALUES (2, 1, 'Transferencia desde cuenta principal', '2026-06-10',
    (SELECT transfer_group_id FROM movement WHERE description = 'Transferencia a inversiones'));

INSERT INTO movement_detail (movement_id, category_id, description, amount)
VALUES (3, 17, 'Salida', -200.00);

INSERT INTO movement_detail (movement_id, category_id, description, amount)
VALUES (4, 17, 'Entrada', 200.00);

-- Demo loan
INSERT INTO loan (owner_id, borrower_name, total_amount, date, description, status)
VALUES (1, 'Persona de ejemplo', 200.00, '2026-06-01', 'Préstamo de prueba', 'partially_paid');

INSERT INTO loan_repayment (loan_id, category_id, amount, date, description)
VALUES (1, 16, 50.00, '2026-06-15', 'Pago parcial de ejemplo');
