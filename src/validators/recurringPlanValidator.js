import { AppError } from '../utils/appError.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MONEY_PATTERN = /^\d{1,13}(?:\.\d{1,2})?$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const MAX_AMOUNT_CENTS = 999999999999999n;
const VALID_FREQUENCIES = ['DAILY', 'WEEKLY', 'MONTHLY'];
const VALID_DAYS_ID = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu'];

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

function todayJakartaIso() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function validateMoney(value, errors) {
  if (typeof value !== 'string' || !MONEY_PATTERN.test(value)) {
    errors.amount = 'Nominal harus berupa string desimal dengan maksimal dua angka pecahan.';
    return null;
  }
  const [whole, fraction = ''] = value.split('.');
  const cents = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents < 1n || cents > MAX_AMOUNT_CENTS) {
    errors.amount = 'Nominal rencana harus antara 0.01 dan 9,999,999,999,999.99.';
    return null;
  }
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

function validateNextRunDate(value, errors) {
  if (typeof value !== 'string' || !DATE_PATTERN.test(value)) {
    errors.next_run_date = 'Tanggal jadwal berikutnya harus menggunakan format YYYY-MM-DD.';
    return null;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    errors.next_run_date = 'Tanggal jadwal berikutnya tidak valid.';
    return null;
  }
  if (value < todayJakartaIso()) {
    errors.next_run_date = 'Tanggal jadwal berikutnya tidak boleh sebelum hari ini (Asia/Jakarta).';
  }
  return value;
}

function validateScheduleConfig(rawConfig, frequency, nextRunDate, errors) {
  if (rawConfig === undefined) {
    const normalized = { remind_time: '08:00' };
    if (frequency === 'MONTHLY' && nextRunDate && DATE_PATTERN.test(nextRunDate)) {
      normalized.anchor_day = Number(nextRunDate.split('-')[2]);
    }
    return normalized;
  }
  if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
    errors.schedule_config = 'schedule_config harus berupa objek JSON.';
    return null;
  }
  if (Buffer.byteLength(JSON.stringify(rawConfig), 'utf8') > 16 * 1024) {
    errors.schedule_config = 'schedule_config maksimal 16 KB.';
    return null;
  }

  const normalized = { ...rawConfig };
  if (normalized.remind_time === undefined || normalized.remind_time === null || normalized.remind_time === '') {
    normalized.remind_time = '08:00';
  } else if (typeof normalized.remind_time !== 'string' || !TIME_PATTERN.test(normalized.remind_time)) {
    errors.schedule_config = 'remind_time harus menggunakan format HH:mm (00:00–23:59).';
  }

  if (frequency === 'WEEKLY' && normalized.hari !== undefined) {
    if (typeof normalized.hari !== 'string' || !VALID_DAYS_ID.includes(normalized.hari)) {
      errors.schedule_config = 'hari untuk jadwal WEEKLY harus Senin sampai Minggu.';
    }
  }

  if (frequency === 'MONTHLY') {
    if (normalized.anchor_day === undefined || normalized.anchor_day === null) {
      if (nextRunDate && DATE_PATTERN.test(nextRunDate)) {
        normalized.anchor_day = Number(nextRunDate.split('-')[2]);
      }
    } else if (!Number.isInteger(normalized.anchor_day) || normalized.anchor_day < 1 || normalized.anchor_day > 31) {
      errors.schedule_config = 'anchor_day untuk jadwal MONTHLY harus bilangan bulat 1–31.';
    }
  }

  return normalized;
}

export function validateRecurringPlanListQuery(query) {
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

  const frequency = query.frequency === undefined || query.frequency === ''
    ? undefined
    : String(query.frequency).trim().toUpperCase();
  if (frequency && !VALID_FREQUENCIES.includes(frequency)) {
    errors.frequency = 'Frekuensi harus DAILY, WEEKLY, atau MONTHLY.';
  }

  let isActive;
  if (query.is_active !== undefined && query.is_active !== '') {
    const raw = String(query.is_active).trim().toLowerCase();
    if (raw === 'true') isActive = true;
    else if (raw === 'false') isActive = false;
    else errors.is_active = 'is_active harus bernilai true atau false.';
  }

  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali parameter pencarian rencana berkala.', errors);
  }

  return { q, frequency, isActive, limit, offset };
}

export function validateRecurringPlanPayload(body, { isCreate }) {
  ensureObject(body);
  const errors = {};

  if (typeof body.target_id !== 'string' || !UUID_PATTERN.test(body.target_id)) {
    errors.target_id = 'target_id harus berupa UUID yang valid.';
  }

  const title = typeof body.title === 'string' ? body.title.trim() : '';
  if (!title) {
    errors.title = 'Judul rencana berkala wajib diisi.';
  } else if (Array.from(title).length > 120) {
    errors.title = 'Judul rencana berkala maksimal 120 karakter.';
  }

  const amount = validateMoney(body.amount, errors);

  const frequency = typeof body.frequency === 'string' ? body.frequency.trim().toUpperCase() : '';
  if (!VALID_FREQUENCIES.includes(frequency)) {
    errors.frequency = 'Frekuensi harus DAILY, WEEKLY, atau MONTHLY.';
  }

  const nextRunDate = validateNextRunDate(body.next_run_date, errors);

  let isActive = isCreate ? true : undefined;
  if (body.is_active !== undefined) {
    if (typeof body.is_active !== 'boolean') {
      errors.is_active = 'is_active harus berupa boolean (true/false).';
    } else {
      isActive = body.is_active;
    }
  }

  const scheduleConfig = validateScheduleConfig(body.schedule_config, frequency, nextRunDate, errors);

  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data rencana setoran berkala.', errors);
  }

  return {
    targetId: body.target_id.toLowerCase(),
    title,
    amount,
    frequency,
    nextRunDate,
    isActive,
    scheduleConfig,
  };
}
