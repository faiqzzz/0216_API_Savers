-- ============================================================================
-- Migration 001: Skema Awal 7 Tabel Savers (PostgreSQL 16)
-- Acuan: SRS Savers v0.4 Bab 6.2 (RAT) & Bab 6.3 (Kamus Data), API Contract v0.5
-- ============================================================================

-- 1. Tabel users
CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name VARCHAR(100) NOT NULL,
    email VARCHAR(150) NOT NULL,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL DEFAULT 'STANDARD',
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_users_email UNIQUE (email),
    CONSTRAINT chk_users_name_non_empty CHECK (char_length(btrim(name)) BETWEEN 1 AND 100),
    CONSTRAINT chk_users_email_normalized CHECK (email = LOWER(BTRIM(email)) AND char_length(email) BETWEEN 3 AND 150),
    CONSTRAINT chk_users_role CHECK (role IN ('STANDARD', 'PRO')),
    CONSTRAINT chk_users_preferences_jsonb CHECK (
        jsonb_typeof(preferences) = 'object'
        AND octet_length(preferences::text) <= 16384
    )
);

-- 2. Tabel refresh_tokens
CREATE TABLE IF NOT EXISTS refresh_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    token_hash TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_refresh_tokens_token_hash UNIQUE (token_hash),
    CONSTRAINT fk_refresh_tokens_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user_id
    ON refresh_tokens (user_id);

CREATE INDEX IF NOT EXISTS idx_refresh_tokens_active_user
    ON refresh_tokens (user_id)
    WHERE revoked_at IS NULL;

-- 3. Tabel categories (user_id NULL = kategori bawaan sistem)
CREATE TABLE IF NOT EXISTS categories (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NULL,
    name VARCHAR(80) NOT NULL,
    type VARCHAR(20) NOT NULL,
    icon VARCHAR(50) NULL,
    color_hex VARCHAR(10) NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_categories_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT chk_categories_name_non_empty CHECK (char_length(btrim(name)) BETWEEN 1 AND 80),
    CONSTRAINT chk_categories_type CHECK (type IN ('INCOME', 'EXPENSE', 'SAVING')),
    CONSTRAINT chk_categories_color_hex CHECK (color_hex IS NULL OR color_hex ~ '^#[0-9A-Fa-f]{6}$'),
    CONSTRAINT chk_categories_metadata_jsonb CHECK (
        jsonb_typeof(metadata) = 'object'
        AND octet_length(metadata::text) <= 16384
    )
);

CREATE INDEX IF NOT EXISTS idx_categories_user_id
    ON categories (user_id);

CREATE INDEX IF NOT EXISTS idx_categories_type
    ON categories (type);

CREATE INDEX IF NOT EXISTS idx_categories_user_created
    ON categories (user_id, created_at DESC, id DESC);

-- 4. Tabel saving_targets
-- UNIQUE (id, user_id) digunakan agar transactions dan recurring_plans dapat
-- menegakkan kepemilikan target (DBR-OWN-1) langsung melalui composite FK.
CREATE TABLE IF NOT EXISTS saving_targets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    category_id UUID NOT NULL,
    title VARCHAR(120) NOT NULL,
    target_amount NUMERIC(15,2) NOT NULL,
    current_amount NUMERIC(15,2) NOT NULL DEFAULT 0.00,
    deadline DATE NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
    custom_fields JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_saving_targets_id_user UNIQUE (id, user_id),
    CONSTRAINT fk_saving_targets_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_saving_targets_category FOREIGN KEY (category_id)
        REFERENCES categories(id) ON DELETE RESTRICT,
    CONSTRAINT chk_saving_targets_title_non_empty CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
    CONSTRAINT chk_saving_targets_target_amount CHECK (target_amount > 0),
    CONSTRAINT chk_saving_targets_current_amount CHECK (current_amount >= 0),
    CONSTRAINT chk_saving_targets_status CHECK (status IN ('ACTIVE', 'COMPLETED', 'PAUSED')),
    CONSTRAINT chk_saving_targets_custom_fields_jsonb CHECK (
        jsonb_typeof(custom_fields) = 'object'
        AND octet_length(custom_fields::text) <= 16384
    )
);

CREATE INDEX IF NOT EXISTS idx_saving_targets_user_status
    ON saving_targets (user_id, status);

CREATE INDEX IF NOT EXISTS idx_saving_targets_user_created
    ON saving_targets (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_saving_targets_active_priority
    ON saving_targets (user_id, deadline ASC, created_at ASC, id ASC)
    WHERE status = 'ACTIVE';

-- 5. Tabel transactions
-- Composite FK (target_id, user_id) -> saving_targets(id, user_id) dengan ON DELETE RESTRICT
-- menjaga dua hal sekaligus: (a) target yang sudah punya DEPOSIT tidak bisa dihapus,
-- (b) target_id wajib dimiliki oleh user_id yang sama (DBR-OWN-1).
CREATE TABLE IF NOT EXISTS transactions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    target_id UUID NULL,
    category_id UUID NOT NULL,
    type VARCHAR(20) NOT NULL,
    amount NUMERIC(15,2) NOT NULL,
    note TEXT NULL,
    transaction_date TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    extra_attributes JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_transactions_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_transactions_target_owner FOREIGN KEY (target_id, user_id)
        REFERENCES saving_targets(id, user_id) ON DELETE RESTRICT,
    CONSTRAINT fk_transactions_category FOREIGN KEY (category_id)
        REFERENCES categories(id) ON DELETE RESTRICT,
    CONSTRAINT chk_transactions_type CHECK (type IN ('DEPOSIT', 'INCOME', 'EXPENSE')),
    CONSTRAINT chk_transactions_amount CHECK (amount > 0),
    CONSTRAINT chk_transactions_note_len CHECK (note IS NULL OR char_length(note) <= 500),
    CONSTRAINT chk_transactions_deposit_target CHECK (
        (type = 'DEPOSIT' AND target_id IS NOT NULL)
        OR (type <> 'DEPOSIT' AND target_id IS NULL)
    ),
    CONSTRAINT chk_transactions_extra_attributes_jsonb CHECK (
        jsonb_typeof(extra_attributes) = 'object'
        AND octet_length(extra_attributes::text) <= 16384
    )
);

CREATE INDEX IF NOT EXISTS idx_transactions_user_date
    ON transactions (user_id, transaction_date DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_transactions_target_deposit
    ON transactions (target_id, transaction_date)
    WHERE type = 'DEPOSIT' AND target_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_transactions_user_type_category_date
    ON transactions (user_id, type, category_id, transaction_date);

-- 6. Tabel recurring_plans (fitur PRO)
-- Composite FK (target_id, user_id) -> saving_targets(id, user_id) dengan ON DELETE CASCADE
-- menjamin rencana berkala hanya merujuk target milik user yang sama (DBR-OWN-1)
-- dan ikut terhapus otomatis ketika target tanpa DEPOSIT dihapus (FR-TGT-4).
CREATE TABLE IF NOT EXISTS recurring_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    target_id UUID NOT NULL,
    title VARCHAR(120) NOT NULL,
    amount NUMERIC(15,2) NOT NULL,
    frequency VARCHAR(20) NOT NULL,
    next_run_date DATE NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    schedule_config JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT fk_recurring_plans_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_recurring_plans_target_owner FOREIGN KEY (target_id, user_id)
        REFERENCES saving_targets(id, user_id) ON DELETE CASCADE,
    CONSTRAINT chk_recurring_plans_title_non_empty CHECK (char_length(btrim(title)) BETWEEN 1 AND 120),
    CONSTRAINT chk_recurring_plans_amount CHECK (amount > 0),
    CONSTRAINT chk_recurring_plans_frequency CHECK (frequency IN ('DAILY', 'WEEKLY', 'MONTHLY')),
    CONSTRAINT chk_recurring_plans_schedule_config_jsonb CHECK (
        jsonb_typeof(schedule_config) = 'object'
        AND octet_length(schedule_config::text) <= 16384
    )
);

CREATE INDEX IF NOT EXISTS idx_recurring_plans_user_created
    ON recurring_plans (user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS idx_recurring_plans_target_id
    ON recurring_plans (target_id);

-- 7. Tabel monthly_budgets (fitur PRO)
CREATE TABLE IF NOT EXISTS monthly_budgets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL,
    category_id UUID NOT NULL,
    period_month INT NOT NULL,
    period_year INT NOT NULL,
    limit_amount NUMERIC(15,2) NOT NULL,
    alert_rules JSONB NOT NULL DEFAULT '{"warning_percent":80,"critical_percent":100}'::jsonb,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_monthly_budgets_user_category_period
        UNIQUE (user_id, category_id, period_month, period_year),
    CONSTRAINT fk_monthly_budgets_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE,
    CONSTRAINT fk_monthly_budgets_category FOREIGN KEY (category_id)
        REFERENCES categories(id) ON DELETE RESTRICT,
    CONSTRAINT chk_monthly_budgets_period_month CHECK (period_month BETWEEN 1 AND 12),
    CONSTRAINT chk_monthly_budgets_period_year CHECK (period_year BETWEEN 2024 AND 2100),
    CONSTRAINT chk_monthly_budgets_limit_amount CHECK (limit_amount > 0),
    CONSTRAINT chk_monthly_budgets_alert_rules_jsonb CHECK (
        jsonb_typeof(alert_rules) = 'object'
        AND octet_length(alert_rules::text) <= 16384
    )
);

CREATE INDEX IF NOT EXISTS idx_monthly_budgets_user_period
    ON monthly_budgets (user_id, period_year, period_month);

CREATE INDEX IF NOT EXISTS idx_monthly_budgets_user_created
    ON monthly_budgets (user_id, created_at DESC, id DESC);

-- Fungsi rekonsiliasi deterministik saldo target (DBR-BAL-1 & FR-TGT-6)
-- Dipanggil di dalam transaksi SQL mutasi DEPOSIT setelah baris saving_targets dikunci FOR UPDATE.
CREATE OR REPLACE FUNCTION reconcile_saving_target_balance(p_target_id UUID)
RETURNS TABLE (
    target_id UUID,
    new_current_amount NUMERIC(15,2),
    new_status VARCHAR(20)
)
LANGUAGE plpgsql
AS $$
DECLARE
    v_target_amount NUMERIC(15,2);
    v_old_status VARCHAR(20);
    v_sum_deposit NUMERIC(15,2);
    v_next_status VARCHAR(20);
BEGIN
    SELECT st.target_amount, st.status
    INTO v_target_amount, v_old_status
    FROM saving_targets st
    WHERE st.id = p_target_id
    FOR UPDATE;

    IF NOT FOUND THEN
        RETURN;
    END IF;

    SELECT COALESCE(SUM(t.amount), 0.00)::NUMERIC(15,2)
    INTO v_sum_deposit
    FROM transactions t
    WHERE t.target_id = p_target_id
      AND t.type = 'DEPOSIT';

    IF v_sum_deposit >= v_target_amount THEN
        v_next_status := 'COMPLETED';
    ELSIF v_old_status = 'COMPLETED' AND v_sum_deposit < v_target_amount THEN
        -- FR-TGT-6: target COMPLETED yang saldonya turun menjadi PAUSED (bukan ACTIVE)
        -- agar tidak melanggar batas 3 target ACTIVE pengguna STANDARD.
        v_next_status := 'PAUSED';
    ELSE
        v_next_status := v_old_status;
    END IF;

    UPDATE saving_targets
    SET current_amount = v_sum_deposit,
        status = v_next_status
    WHERE id = p_target_id;

    RETURN QUERY SELECT p_target_id, v_sum_deposit, v_next_status;
END;
$$;
