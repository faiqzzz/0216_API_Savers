import { AppError } from '../utils/appError.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONEY_PATTERN = /^\d{1,13}(?:\.\d{1,2})?$/;
const MAX_TARGET_CENTS = 999999999999999n;

function ensureObject(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'INVALID_REQUEST', 'Body permintaan harus berupa objek JSON.');
  }
}

function validateUuid(value, field, errors) {
  if (typeof value !== 'string' || !UUID_PATTERN.test(value)) {
    errors[field] = `${field} harus berupa UUID yang valid.`;
  }
}

function validateMoney(value, field, errors) {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) {
    errors[field] = 'Nominal harus berupa string desimal dengan maksimal dua angka pecahan.';
    return null;
  }
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents < 1n || cents > MAX_TARGET_CENTS) {
    errors[field] = 'Nominal target harus antara 0.01 dan 9,999,999,999,999.99.';
    return null;
  }
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

function validateDeadline(value, field, errors, { allowPast = false } = {}) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    errors[field] = 'Tenggat harus menggunakan format YYYY-MM-DD.';
    return null;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    errors[field] = 'Tanggal tenggat tidak valid.';
    return null;
  }
  if (!allowPast) {
    const todayJakarta = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Jakarta', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date());
    if (value < todayJakarta) errors[field] = 'Tenggat tidak boleh sebelum tanggal hari ini.';
  }
  return value;
}

function validateCustomFields(value, field, errors) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors[field] = 'Field dinamis harus berupa objek JSON.';
    return null;
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > 16 * 1024) {
    errors[field] = 'Field dinamis maksimal 16 KB.';
    return null;
  }
  return value;
}

function throwValidation(errors) {
  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data target.', errors);
  }
}

function parsePaginationNumber(rawValue, defaultValue) {
  if (rawValue === undefined) return defaultValue;
  if (typeof rawValue === 'string' && rawValue.trim() === '') return Number.NaN;
  return Number(rawValue);
}

export function validateTargetListQuery(query) {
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
  if (q.length > 120) errors.q = 'Pencarian maksimal 120 karakter.';
  const status = query.status === undefined ? undefined : String(query.status).toUpperCase();
  if (status && !['ACTIVE', 'COMPLETED', 'PAUSED'].includes(status)) {
    errors.status = 'Status target tidak valid.';
  }
  let categoryId;
  if (query.category_id !== undefined) {
    validateUuid(query.category_id, 'category_id', errors);
    categoryId = query.category_id;
  }
  throwValidation(errors);
  return { q, status, categoryId, limit, offset };
}

export function validateTargetCreate(body) {
  ensureObject(body);
  const errors = {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) errors.title = 'Judul target wajib diisi.';
  else if (Array.from(title).length > 120) errors.title = 'Judul target maksimal 120 karakter.';
  validateUuid(body.category_id, 'category_id', errors);
  const targetAmount = validateMoney(body.target_amount, 'target_amount', errors);
  const deadline = validateDeadline(body.deadline, 'deadline', errors);
  const customFields = validateCustomFields(body.custom_fields, 'custom_fields', errors);
  if (Object.hasOwn(body, 'current_amount')) errors.current_amount = 'Saldo target ditetapkan server dan tidak dapat diisi.';
  throwValidation(errors);
  return { title, categoryId: body.category_id, targetAmount, deadline, customFields };
}

export function validateTargetUpdate(body) {
  ensureObject(body);
  const errors = {};
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) errors.title = 'Judul target wajib diisi.';
  else if (Array.from(title).length > 120) errors.title = 'Judul target maksimal 120 karakter.';
  validateUuid(body.category_id, 'category_id', errors);
  const targetAmount = validateMoney(body.target_amount, 'target_amount', errors);
  // Deadline yang dikirim wajib >= hari ini (Asia/Jakarta). Jika tidak dikirim pada PUT,
  // repository tetap memvalidasi deadline tersimpan agar target bertenggat lampau tidak lolos.
  const deadline = body.deadline === undefined
    ? undefined
    : validateDeadline(body.deadline, 'deadline', errors);
  const customFields = validateCustomFields(body.custom_fields, 'custom_fields', errors);
  let status;
  if (body.status !== undefined) {
    const normalized = typeof body.status === 'string' ? body.status.trim().toUpperCase() : '';
    if (!['ACTIVE', 'PAUSED', 'COMPLETED'].includes(normalized)) {
      errors.status = 'Status target harus ACTIVE atau PAUSED.';
    } else {
      status = normalized;
    }
  }
  if (Object.hasOwn(body, 'current_amount')) {
    errors.current_amount = 'Saldo target ditetapkan server dan tidak dapat diubah langsung.';
  }
  throwValidation(errors);
  return { title, categoryId: body.category_id, targetAmount, deadline, status, customFields };
}
