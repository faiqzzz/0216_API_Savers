import { AppError } from '../utils/appError.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONEY_PATTERN = /^\d{1,13}(?:\.\d{1,2})?$/;
const MAX_AMOUNT_CENTS = 999999999999999n;
const DEFAULT_ALERT_RULES = Object.freeze({ warning_percent: 80, critical_percent: 100 });

function ensureObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'INVALID_REQUEST', 'Body permintaan harus berupa objek JSON.');
  }
}

function parsePaginationNumber(rawValue, defaultValue) {
  if (rawValue === undefined) return defaultValue;
  if (typeof rawValue === 'string' && rawValue.trim() === '') return Number.NaN;
  return Number(rawValue);
}

function parseOptionalIntQuery(rawValue) {
  if (rawValue === undefined || rawValue === '') return undefined;
  const trimmed = String(rawValue).trim();
  if (!/^-?\d+$/.test(trimmed)) return Number.NaN;
  return Number(trimmed);
}

function validateMoney(value, errors) {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) {
    errors.limit_amount = 'Batas anggaran harus berupa string desimal dengan maksimal dua angka pecahan.';
    return null;
  }
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents < 1n || cents > MAX_AMOUNT_CENTS) {
    errors.limit_amount = 'Batas anggaran harus antara 0.01 dan 9,999,999,999,999.99.';
    return null;
  }
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

function validateAlertRules(rawRules, { isCreate }, errors) {
  if (rawRules === undefined) {
    return isCreate ? { ...DEFAULT_ALERT_RULES } : undefined;
  }
  if (!rawRules || typeof rawRules !== 'object' || Array.isArray(rawRules)) {
    errors.alert_rules = 'alert_rules harus berupa objek JSON.';
    return null;
  }
  if (Buffer.byteLength(JSON.stringify(rawRules), 'utf8') > 16 * 1024) {
    errors.alert_rules = 'alert_rules maksimal 16 KB.';
    return null;
  }

  const keys = Object.keys(rawRules);
  if (keys.length === 0) {
    return { ...DEFAULT_ALERT_RULES };
  }

  const normalized = { ...rawRules };
  const warning = normalized.warning_percent === undefined
    ? DEFAULT_ALERT_RULES.warning_percent
    : normalized.warning_percent;
  const critical = normalized.critical_percent === undefined
    ? DEFAULT_ALERT_RULES.critical_percent
    : normalized.critical_percent;

  if (
    typeof warning !== 'number' || !Number.isFinite(warning)
    || typeof critical !== 'number' || !Number.isFinite(critical)
  ) {
    errors.alert_rules = 'warning_percent dan critical_percent harus berupa angka yang valid.';
    return null;
  }

  if (warning < 0 || critical > 100 || warning >= critical) {
    errors.alert_rules = 'Ambang peringatan harus memenuhi 0 <= warning_percent < critical_percent <= 100.';
    return null;
  }

  normalized.warning_percent = warning;
  normalized.critical_percent = critical;
  if (Buffer.byteLength(JSON.stringify(normalized), 'utf8') > 16 * 1024) {
    errors.alert_rules = 'alert_rules maksimal 16 KB.';
    return null;
  }
  return normalized;
}

export function validateBudgetListQuery(query) {
  const paginationErrors = {};
  const limit = parsePaginationNumber(query.limit, 100);
  const offset = parsePaginationNumber(query.offset, 0);
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    paginationErrors.limit = 'limit harus berupa bilangan bulat antara 1 dan 100.';
  }
  if (!Number.isInteger(offset) || offset < 0) {
    paginationErrors.offset = 'offset harus berupa bilangan bulat nonnegatif.';
  }
  if (Object.keys(paginationErrors).length) {
    throw new AppError(400, 'INVALID_QUERY', 'Parameter pagination tidak valid.', paginationErrors);
  }

  const errors = {};
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (Array.from(q).length > 80) {
    errors.q = 'Pencarian nama kategori maksimal 80 karakter.';
  }

  let categoryId;
  if (query.category_id !== undefined && query.category_id !== '') {
    const rawCat = String(query.category_id).trim();
    if (!UUID_PATTERN.test(rawCat)) {
      errors.category_id = 'category_id harus berupa UUID yang valid.';
    } else {
      categoryId = rawCat.toLowerCase();
    }
  }

  const periodMonth = parseOptionalIntQuery(query.period_month);
  if (periodMonth !== undefined && (!Number.isInteger(periodMonth) || periodMonth < 1 || periodMonth > 12)) {
    errors.period_month = 'period_month harus berupa bilangan bulat antara 1 dan 12.';
  }

  const periodYear = parseOptionalIntQuery(query.period_year);
  if (periodYear !== undefined && (!Number.isInteger(periodYear) || periodYear < 2024)) {
    errors.period_year = 'period_year harus berupa bilangan bulat minimal 2024.';
  }

  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali parameter filter anggaran bulanan.', errors);
  }

  return { q, categoryId, periodMonth, periodYear, limit, offset };
}

export function validateBudgetPayload(body, { isCreate }) {
  ensureObject(body);
  const errors = {};

  if (typeof body.category_id !== 'string' || !UUID_PATTERN.test(body.category_id)) {
    errors.category_id = 'category_id harus berupa UUID yang valid.';
  }

  if (typeof body.period_month !== 'number' || !Number.isInteger(body.period_month) || body.period_month < 1 || body.period_month > 12) {
    errors.period_month = 'period_month harus berupa bilangan bulat antara 1 dan 12.';
  }

  if (typeof body.period_year !== 'number' || !Number.isInteger(body.period_year) || body.period_year < 2024) {
    errors.period_year = 'period_year harus berupa bilangan bulat minimal 2024.';
  }

  const limitAmount = validateMoney(body.limit_amount, errors);
  const alertRules = validateAlertRules(body.alert_rules, { isCreate }, errors);

  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data anggaran bulanan.', errors);
  }

  return {
    categoryId: body.category_id.toLowerCase(),
    periodMonth: body.period_month,
    periodYear: body.period_year,
    limitAmount,
    alertRules,
  };
}
