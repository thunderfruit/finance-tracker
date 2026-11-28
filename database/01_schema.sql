-- ============================================
-- Personal Finance Tracker v2 — Database Schema
-- ============================================

-- Required extension for UUID generation
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ENUM: category type (stable — unlikely to grow)
CREATE TYPE category_type AS ENUM ('income', 'expense', 'transfer');

-- ============================================
-- OWNER
-- ============================================
CREATE TABLE owner (
    owner_id    SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL,
    description VARCHAR(200),
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    is_deleted  BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at  TIMESTAMP
);

-- ============================================
-- PERIOD
-- ============================================
CREATE TABLE period (
    period_id   SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL,
    start_date  DATE NOT NULL,
    end_date    DATE NOT NULL,
    description VARCHAR(200),
    created_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ============================================
-- ACCOUNT
-- ============================================
CREATE TABLE account (
    account_id  SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL,
    description VARCHAR(200),
    type        VARCHAR(50) NOT NULL
                CHECK (type IN ('debit', 'credit', 'investment', 'cash', 'salary')),
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ============================================
-- CATEGORY
-- ============================================
CREATE TABLE category (
    category_id SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL,
    description VARCHAR(200),
    type        category_type NOT NULL
);

-- ============================================
-- CATALOG ITEM
-- ============================================
CREATE TABLE catalog_item (
    catalog_item_id  SERIAL PRIMARY KEY,
    category_id      INTEGER NOT NULL REFERENCES category(category_id),
    name             VARCHAR(100) NOT NULL,
    unit             VARCHAR(50) NOT NULL
);

-- ============================================
-- MOVEMENT
-- ============================================
CREATE TABLE movement (
    movement_id       SERIAL PRIMARY KEY,
    account_id        INTEGER NOT NULL REFERENCES account(account_id),
    owner_id          INTEGER NOT NULL REFERENCES owner(owner_id),
    period_id         INTEGER REFERENCES period(period_id),
    description       VARCHAR(100),
    notes             TEXT,
    date              DATE NOT NULL,
    currency          VARCHAR(3) NOT NULL DEFAULT 'PEN',
    exchange_rate     DECIMAL(10,4) NOT NULL DEFAULT 1.0000,
    is_recurring      BOOLEAN NOT NULL DEFAULT FALSE,
    transfer_group_id UUID,
    created_at        TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMP NOT NULL DEFAULT NOW(),
    is_deleted        BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at        TIMESTAMP
);

-- ============================================
-- MOVEMENT DETAIL
-- ============================================
CREATE TABLE movement_detail (
    detail_id   SERIAL PRIMARY KEY,
    movement_id INTEGER NOT NULL REFERENCES movement(movement_id),
    category_id INTEGER NOT NULL REFERENCES category(category_id),
    description VARCHAR(100),
    amount      DECIMAL(10,2) NOT NULL CHECK (amount <> 0),
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    is_deleted  BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at  TIMESTAMP
);

-- ============================================
-- PURCHASE ITEM
-- ============================================
CREATE TABLE purchase_item (
    purchase_item_id  SERIAL PRIMARY KEY,
    detail_id         INTEGER NOT NULL REFERENCES movement_detail(detail_id),
    catalog_item_id   INTEGER REFERENCES catalog_item(catalog_item_id),
    name              VARCHAR(100) NOT NULL,
    quantity          DECIMAL(10,3) NOT NULL CHECK (quantity > 0),
    unit              VARCHAR(50) NOT NULL,
    unit_price        DECIMAL(10,2) NOT NULL CHECK (unit_price > 0),
    total             DECIMAL(10,2) NOT NULL CHECK (total <> 0),
    created_at        TIMESTAMP NOT NULL DEFAULT NOW()
);

-- ============================================
-- LOAN
-- ============================================
CREATE TABLE loan (
    loan_id       SERIAL PRIMARY KEY,
    owner_id      INTEGER NOT NULL REFERENCES owner(owner_id),
    borrower_name VARCHAR(100) NOT NULL,
    total_amount  DECIMAL(10,2) NOT NULL CHECK (total_amount > 0),
    date          DATE NOT NULL,
    description   VARCHAR(100),
    notes         TEXT,
    status        VARCHAR(20) NOT NULL DEFAULT 'active'
                  CHECK (status IN ('active', 'partially_paid', 'paid', 'cancelled')),
    created_at    TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMP NOT NULL DEFAULT NOW(),
    is_deleted    BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at    TIMESTAMP
);

-- ============================================
-- LOAN REPAYMENT
-- ============================================
CREATE TABLE loan_repayment (
    repayment_id  SERIAL PRIMARY KEY,
    loan_id       INTEGER NOT NULL REFERENCES loan(loan_id),
    category_id   INTEGER NOT NULL REFERENCES category(category_id),
    amount        DECIMAL(10,2) NOT NULL CHECK (amount > 0),
    date          DATE NOT NULL,
    description   VARCHAR(100),
    created_at    TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMP NOT NULL DEFAULT NOW(),
    is_deleted    BOOLEAN NOT NULL DEFAULT FALSE,
    deleted_at    TIMESTAMP
);