import { AppError } from '../utils/appError.js';

export function validateProfilePatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new AppError(400, 'INVALID_REQUEST', 'Body permintaan harus berupa objek JSON.');
  }

  const errors = {};
  const hasName = Object.hasOwn(body, 'name');
  const hasPreferences = Object.hasOwn(body, 'preferences');

  if (Object.hasOwn(body, 'email')) {
    errors.email = 'Alamat email bersifat tetap (read-only) dan tidak dapat diubah.';
  }
  if (Object.hasOwn(body, 'role')) {
    errors.role = 'Role akun tidak dapat diubah melalui endpoint profil.';
  }

  let name;
  if (hasName) {
    if (typeof body.name !== 'string') {
      errors.name = 'Nama lengkap harus berupa teks.';
    } else {
      const trimmed = body.name.trim();
      if (!trimmed) {
        errors.name = 'Nama lengkap wajib diisi.';
      } else if (Array.from(trimmed).length > 100) {
        errors.name = 'Nama lengkap maksimal 100 karakter.';
      } else {
        name = trimmed;
      }
    }
  }

  let preferences;
  if (hasPreferences) {
    const val = body.preferences;
    if (!val || typeof val !== 'object' || Array.isArray(val)) {
      errors.preferences = 'Preferensi harus berupa objek JSON yang valid.';
    } else if (Buffer.byteLength(JSON.stringify(val), 'utf8') > 16 * 1024) {
      errors.preferences = 'Ukuran preferensi maksimal 16 KB.';
    } else {
      preferences = val;
    }
  }

  if (!hasName && !hasPreferences && Object.keys(errors).length === 0) {
    errors.body = 'Sertakan minimal field name atau preferences untuk diperbarui.';
  }

  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali data profil.', errors);
  }

  return { hasName, name, hasPreferences, preferences };
}
