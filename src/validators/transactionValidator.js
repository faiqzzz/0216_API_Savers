import { AppError } from '../utils/appError.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONEY_PATTERN = /^\d{1,13}(?:\.\d{1,2})?$/;
const DATE_ONLY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MAX_AMOUNT_CENTS = 999999999999999n;
const VALID_TYPES = ['DEPOSIT', 'INCOME', 'EXPENSE'];

export const EXPECTED_CATEGORY_TYPE = {
  DEPOSIT: 'SAVING',
  INCOME: 'INCOME',
  EXPENSE: 'EXPENSE',
};

function ensureObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'INVALID_REQUEST', 'Body permintaan harus berupa objek JSON.');
  }
}

function validateUuid(value, field, errors) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    errors[field] = `${field} harus berupa UUID yang valid.`;
    return null;
  }
  return value.toLowerCase();
}

function validateMoney(value, field, errors) {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) {
    errors[field] = 'Nominal harus berupa string desimal dengan maksimal dua angka pecahan.';
    return null;
  }
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents < 1n || cents > MAX_AMOUNT_CENTS) {
    errors[field] = 'Nominal transaksi harus antara 0.01 dan 9,999,999,999,999.99.';
    return null;
  }
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

function validateExtraAttributes(value, field, errors) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors[field] = 'Atribut tambahan harus berupa objek JSON.';
    return null;
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > 16 * 1024) {
    errors[field] = 'Atribut tambahan maksimal 16 KB.';
    return null;
  }
  return value;
}

function validateNote(value, field, errors) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    errors[field] = 'Catatan transaksi harus berupa teks.';
    return null;
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (Array.from(trimmed).length > 500) {
    errors[field] = 'Catatan transaksi maksimal 500 karakter.';
    return null;
  }
  return trimmed;
}

function validateTransactionDate(value, field, errors, { optional = false } = {}) {
  if (value === undefined || value === null || value === '') {
    if (optional) return null;
    errors[field] = 'Tanggal transaksi wajib diisi dalam format ISO 8601.';
    return null;
  }
  if (typeof value !== 'string') {
    errors[field] = 'Tanggal transaksi harus berupa string ISO 8601.';
    return null;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    errors[field] = 'Format tanggal transaksi tidak valid.';
    return null;
  }
  return parsed.toISOString();
}

function validateFilterDate(value, field, errors, isEndOfDay) {
  if (value === undefined || value === '') return null;
  if (typeof value !== 'string') {
    errors[field] = `${field} harus berupa tanggal YYYY-MM-DD atau timestamp ISO 8601.`;
    return null;
  }
  if (DATE_ONLY_PATTERN.test(value)) {
    const check = new Date(`${value}T00:00:00.000Z`);
    if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== value) {
      errors[field] = `Tanggal ${field} tidak valid.`;
      return null;
    }
    return isEndOfDay ? `${value}T23:59:59.999+07:00` : `${value}T00:00:00.000+07:00`;
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    errors[field] = `Format tanggal ${field} tidak valid.`;
    return null;
  }
  return parsed.toISOString();
}

function throwValidation(errors) {
  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data transaksi.', errors);
  }
}

function parsePaginationNumber(rawValue, defaultValue) {
  if (rawValue === undefined) return defaultValue;
  if (typeof rawValue === 'string' && rawValue.trim() === '') return Number.NaN;
  return Number(rawValue);
}

export function validateTransactionListQuery(query) {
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
  if (Array.from(q).length > 120) {
    errors.q = 'Pencarian maksimal 120 karakter.';
  }

  const type = query.type === undefined || query.type === ''
    ? undefined
    : String(query.type).trim().toUpperCase();
  if (type && !VALID_TYPES.includes(type)) {
    errors.type = 'Tipe transaksi harus DEPOSIT, INCOME, atau EXPENSE.';
  }

  let categoryId;
  if (query.category_id !== undefined && query.category_id !== '') {
    categoryId = validateUuid(query.category_id, 'category_id', errors);
  }

  let targetId;
  if (query.target_id !== undefined && query.target_id !== '') {
    targetId = validateUuid(query.target_id, 'target_id', errors);
  }

  const from = validateFilterDate(query.from, 'from', errors, false);
  const to = validateFilterDate(query.to, 'to', errors, true);
  if (from && to && new Date(from).getTime() > new Date(to).getTime()) {
    errors.from = 'Tanggal mulai tidak boleh melebihi tanggal akhir.';
  }

  throwValidation(errors);
  return { q, type, categoryId, targetId, from, to, limit, offset };
}

function validateTransactionBody(body, { isCreate }) {
  ensureObject(body);
  const errors = {};

  let id = null;
  if (isCreate && body.id !== undefined && body.id !== null) {
    id = validateUuid(body.id, 'id', errors);
  }

  const type = typeof body.type === 'string' ? body.type.trim().toUpperCase() : '';
  if (!VALID_TYPES.includes(type)) {
    errors.type = 'Tipe transaksi harus DEPOSIT, INCOME, atau EXPENSE.';
  }

  const categoryId = validateUuid(body.category_id, 'category_id', errors);

  let targetId = null;
  if (type === 'DEPOSIT') {
    targetId = validateUuid(body.target_id, 'target_id', errors);
  } else if (type && body.target_id !== undefined && body.target_id !== null && body.target_id !== '') {
    errors.target_id = 'target_id hanya digunakan untuk transaksi bertipe DEPOSIT.';
  }

  let recurringPlanId = null;
  if (isCreate && body.recurring_plan_id !== undefined && body.recurring_plan_id !== null) {
    if (type && type !== 'DEPOSIT') {
      errors.recurring_plan_id = 'recurring_plan_id hanya dapat digunakan untuk transaksi DEPOSIT.';
    } else {
      recurringPlanId = validateUuid(body.recurring_plan_id, 'recurring_plan_id', errors);
    }
  }

  const amount = validateMoney(body.amount, 'amount', errors);
  const note = validateNote(body.note, 'note', errors);
  const transactionDate = validateTransactionDate(body.transaction_date, 'transaction_date', errors, {
    optional: true,
  });
  const extraAttributes = validateExtraAttributes(body.extra_attributes, 'extra_attributes', errors);

  throwValidation(errors);
  return {
    id,
    type,
    categoryId,
    targetId,
    recurringPlanId,
    amount,
    note,
    transactionDate,
    extraAttributes,
  };
}

export function validateTransactionCreate(body) {
  return validateTransactionBody(body, { isCreate: true });
}

export function validateTransactionUpdate(body) {
  return validateTransactionBody(body, { isCreate: false });
}
