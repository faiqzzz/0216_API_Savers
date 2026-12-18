-- ============================================================================
-- Seed 001: Kategori Bawaan Sistem (Idempoten, user_id = NULL)
-- Acuan: SRS Savers v0.4 Subbab 6.3.3b (UUID c0000000-0000-4000-8000-00000000000x)
-- ============================================================================

INSERT INTO categories (id, user_id, name, type, icon, color_hex, metadata)
VALUES
    -- Kategori SAVING bawaan
    (
        'c0000000-0000-4000-8000-000000000001',
        NULL,
        'Dana Darurat',
        'SAVING',
        'savings',
        '#0F766E',
        '{"bawaan":true}'::jsonb
    ),
    (
        'c0000000-0000-4000-8000-000000000003',
        NULL,
        'Tabungan Umum',
        'SAVING',
        'account_balance_wallet',
        '#10B981',
        '{"bawaan":true}'::jsonb
    ),
    (
        'c0000000-0000-4000-8000-000000000004',
        NULL,
        'Pendidikan',
        'SAVING',
        'school',
        '#1D4ED8',
        '{"bawaan":true}'::jsonb
    ),
    -- Kategori EXPENSE bawaan
    (
        'c0000000-0000-4000-8000-000000000002',
        NULL,
        'Makanan',
        'EXPENSE',
        'restaurant',
        '#DC2626',
        '{"bawaan":true}'::jsonb
    ),
    (
        'c0000000-0000-4000-8000-000000000005',
        NULL,
        'Transportasi',
        'EXPENSE',
        'directions_bus',
        '#EA580C',
        '{"bawaan":true}'::jsonb
    ),
    (
        'c0000000-0000-4000-8000-000000000006',
        NULL,
        'Tagihan & Utilitas',
        'EXPENSE',
        'receipt_long',
        '#B91C1C',
        '{"bawaan":true}'::jsonb
    ),
    -- Kategori INCOME bawaan
    (
        'c0000000-0000-4000-8000-000000000007',
        NULL,
        'Gaji',
        'INCOME',
        'payments',
        '#15803D',
        '{"bawaan":true}'::jsonb
    ),
    (
        'c0000000-0000-4000-8000-000000000008',
        NULL,
        'Bonus & Freelance',
        'INCOME',
        'work',
        '#047857',
        '{"bawaan":true}'::jsonb
    ),
    (
        'c0000000-0000-4000-8000-000000000009',
        NULL,
        'Pemasukan Lainnya',
        'INCOME',
        'trending_up',
        '#0D9488',
        '{"bawaan":true}'::jsonb
    )
ON CONFLICT (id) DO NOTHING;
