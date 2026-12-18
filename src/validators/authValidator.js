import { AppError } from '../utils/appError.js';

export const NAME_MAX_LENGTH = 100;
export const EMAIL_MAX_LENGTH = 150;
export const PASSWORD_MIN_UNICODE_CHARS = 8;
export const PASSWORD_MAX_UTF8_BYTES = 72;

const EMAIL_REGEX = /^[A-Za-z0-9+_.-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const ALLOWED_ROLES = new Set(['STANDARD', 'PRO']);

function ensureObjectBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'INVALID_REQUEST', 'Body permintaan harus berupa objek JSON.');
  }
}

/**
 * Validasi payload POST /api/auth/register sesuai docs/API_CONTRACT_v0.5.md Bagian 4.1:
 * - name: 1-100 karakter setelah trim.
 * - email: format email valid, maks 150 karakter, dinormalisasi LOWER(TRIM(email)).
 * - password: minimal 8 karakter Unicode (code points) & maksimal 72 byte UTF-8 (batas bcrypt).
 * - confirm_password: wajib sama dengan password.
 */
export function validateRegisterPayload(body) {
  ensureObjectBody(body);

  const fields = {};

  const rawName = typeof body.name === 'string' ? body.name.trim() : '';
  const nameCharCount = Array.from(rawName).length;
  if (nameCharCount === 0) {
    fields.name = 'Nama lengkap wajib diisi.';
  } else if (nameCharCount > NAME_MAX_LENGTH) {
    fields.name = `Nama lengkap maksimal ${NAME_MAX_LENGTH} karakter.`;
  }

  const rawEmail = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!rawEmail) {
    fields.email = 'Email wajib diisi.';
  } else if (rawEmail.length > EMAIL_MAX_LENGTH) {
    fields.email = `Email maksimal ${EMAIL_MAX_LENGTH} karakter.`;
  } else if (!EMAIL_REGEX.test(rawEmail)) {
    fields.email = 'Format email tidak valid.';
  }

  const password = typeof body.password === 'string' ? body.password : '';
  const unicodeCharCount = Array.from(password).length;
  const utf8ByteCount = Buffer.byteLength(password, 'utf8');

  if (password.length === 0) {
    fields.password = 'Kata sandi wajib diisi.';
  } else if (unicodeCharCount < PASSWORD_MIN_UNICODE_CHARS) {
    fields.password = `Kata sandi minimal ${PASSWORD_MIN_UNICODE_CHARS} karakter.`;
  } else if (utf8ByteCount > PASSWORD_MAX_UTF8_BYTES) {
    fields.password = `Kata sandi maksimal ${PASSWORD_MAX_UTF8_BYTES} byte UTF-8.`;
  }

  const confirmPassword = typeof body.confirm_password === 'string' ? body.confirm_password : '';
  if (confirmPassword.length === 0) {
    fields.confirm_password = 'Konfirmasi kata sandi wajib diisi.';
  } else if (confirmPassword !== password) {
    fields.confirm_password = 'Konfirmasi kata sandi tidak cocok.';
  }

  if (Object.keys(fields).length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data yang dimasukkan.', fields);
  }

  return {
    name: rawName,
    email: rawEmail,
    password,
  };
}

/**
 * Validasi payload POST /api/auth/login sesuai docs/API_CONTRACT_v0.5.md Bagian 4.2:
 * - email & password wajib diisi; aturan minimum registrasi (8 karakter) tidak berlaku.
 */
export function validateLoginPayload(body) {
  ensureObjectBody(body);

  const fields = {};

  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  if (!email) {
    fields.email = 'Email wajib diisi.';
  }

  const password = typeof body.password === 'string' ? body.password : '';
  if (password.length === 0) {
    fields.password = 'Kata sandi wajib diisi.';
  }

  if (Object.keys(fields).length > 0) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data yang dimasukkan.', fields);
  }

  return { email, password };
}

/**
 * Validasi payload POST /api/auth/refresh & POST /api/auth/logout.
 * Body hilang atau malformed mengembalikan 400 sesuai kontrak v0.5 Bagian 4.4.
 */
export function validateRefreshTokenPayload(body) {
  ensureObjectBody(body);

  const refreshToken = typeof body.refresh_token === 'string' ? body.refresh_token.trim() : '';
  if (!refreshToken) {
    throw new AppError(400, 'INVALID_REQUEST', 'refresh_token wajib diisi.', {
      refresh_token: 'refresh_token wajib diisi.',
    });
  }

  return { refreshToken };
}

/**
 * Validasi payload POST /api/auth/switch-plan.
 */
export function validateSwitchPlanPayload(body) {
  ensureObjectBody(body);

  const targetRole = typeof body.target_role === 'string' ? body.target_role.trim().toUpperCase() : '';
  if (!ALLOWED_ROLES.has(targetRole)) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data yang dimasukkan.', {
      target_role: 'target_role harus bernilai STANDARD atau PRO.',
    });
  }

  return { targetRole };
}
