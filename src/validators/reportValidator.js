import { AppError } from '../utils/appError.js';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VALID_FORMATS = ['csv', 'pdf'];
const MAX_RANGE_DAYS_INCLUSIVE = 366;

function todayJakartaIso() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function parseStrictIsoDate(raw) {
  if (typeof raw !== 'string' || !DATE_PATTERN.test(raw)) return null;
  const parsed = new Date(`${raw}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== raw) return null;
  return parsed;
}

export function validateReportSummaryQuery(query) {
  const errors = {};
  const fromRaw = typeof query.from === 'string' ? query.from.trim() : '';
  const toRaw = typeof query.to === 'string' ? query.to.trim() : '';
  const formatRaw = typeof query.format === 'string' ? query.format.trim().toLowerCase() : '';

  const fromDate = parseStrictIsoDate(fromRaw);
  const toDate = parseStrictIsoDate(toRaw);

  if (!fromDate) {
    errors.from = 'Tanggal mulai (from) wajib menggunakan format YYYY-MM-DD yang valid.';
  }
  if (!toDate) {
    errors.to = 'Tanggal selesai (to) wajib menggunakan format YYYY-MM-DD yang valid.';
  }
  if (!VALID_FORMATS.includes(formatRaw)) {
    errors.format = 'Format laporan wajib bernilai csv atau pdf.';
  }

  if (fromDate && toDate) {
    const today = todayJakartaIso();
    if (fromRaw > toRaw) {
      errors.from = 'Tanggal mulai tidak boleh lebih besar dari tanggal selesai.';
    } else if (toRaw > today) {
      errors.to = 'Tanggal selesai tidak boleh melebihi tanggal hari ini (Asia/Jakarta).';
    } else {
      const inclusiveDays = Math.round((toDate.getTime() - fromDate.getTime()) / 86400000) + 1;
      if (inclusiveDays > MAX_RANGE_DAYS_INCLUSIVE) {
        errors.to = 'Rentang tanggal laporan maksimal 366 hari. Persempit rentang tanggal.';
      }
    }
  }

  if (Object.keys(errors).length) {
    throw new AppError(422, 'VALIDATION_ERROR', 'Periksa kembali parameter laporan.', errors);
  }

  return {
    from: fromRaw,
    to: toRaw,
    format: formatRaw,
  };
}
