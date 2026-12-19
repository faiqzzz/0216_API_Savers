import { AppError } from '../utils/appError.js';

const VALID_TYPES = ['INCOME', 'EXPENSE', 'SAVING'];
const COLOR_HEX_PATTERN = /^#[0-9A-Fa-f]{6}$/;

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

function validateMetadata(value, errors) {
  if (value === undefined) return {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    errors.metadata = 'Metadata kategori harus berupa objek JSON.';
    return null;
  }
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > 16 * 1024) {
    errors.metadata = 'Metadata kategori maksimal 16 KB.';
    return null;
  }
  return value;
}

export function validateCategoryListQuery(query) {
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

  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (Array.from(q).length > 80) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Kata pencarian maksimal 80 karakter.', {
      q: 'Kata pencarian maksimal 80 karakter.',
    });
  }

  const type = query.type === undefined || query.type === ''
    ? undefined
    : String(query.type).trim().toUpperCase();
  if (type && !VALID_TYPES.includes(type)) {
    throw new AppError(400, 'INVALID_QUERY', 'Jenis kategori tidak valid.', {
      type: 'Gunakan INCOME, EXPENSE, atau SAVING.',
    });
  }

  return { q, type, limit, offset };
}

export function validateCategoryPayload(body) {
  ensureObject(body);
  const errors = {};

  const name = typeof body.name === 'string' ? body.name.trim() : '';
  if (!name) {
    errors.name = 'Nama kategori wajib diisi.';
  } else if (Array.from(name).length > 80) {
    errors.name = 'Nama kategori maksimal 80 karakter.';
  }

  const type = typeof body.type === 'string' ? body.type.trim().toUpperCase() : '';
  if (!VALID_TYPES.includes(type)) {
    errors.type = 'Tipe kategori harus INCOME, EXPENSE, atau SAVING.';
  }

  let icon = null;
  if (body.icon !== undefined && body.icon !== null) {
    if (typeof body.icon !== 'string') {
      errors.icon = 'Ikon kategori harus berupa teks.';
    } else {
      const trimmed = body.icon.trim();
      if (trimmed.length > 0) {
        if (Array.from(trimmed).length > 50) {
          errors.icon = 'Ikon kategori maksimal 50 karakter.';
        } else {
          icon = trimmed;
        }
      }
    }
  }

  let colorHex = null;
  if (body.color_hex !== undefined && body.color_hex !== null) {
    if (typeof body.color_hex !== 'string') {
      errors.color_hex = 'Warna kategori harus berupa string hex #RRGGBB.';
    } else {
      const trimmed = body.color_hex.trim();
      if (trimmed.length > 0) {
        if (!COLOR_HEX_PATTERN.test(trimmed)) {
          errors.color_hex = 'Format warna harus #RRGGBB (contoh: #0F766E).';
        } else {
          colorHex = trimmed.toUpperCase();
        }
      }
    }
  }

  const metadata = validateMetadata(body.metadata, errors);

  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data kategori.', errors);
  }

  return { name, type, icon, colorHex, metadata };
}
