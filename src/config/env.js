import fs from 'node:fs';
import path from 'node:path';

const ALLOWED_NODE_ENVS = new Set(['development', 'demo', 'test', 'production']);
const SIZE_LIMIT_PATTERN = /^\d+(b|kb|mb)$/i;

/**
 * Memuat pasangan KEY=VALUE dari file .env lokal tanpa menimpa variabel
 * environment yang sudah disetel di sistem/shell.
 */
export function loadDotEnvFile(envFilePath = path.resolve(process.cwd(), '.env')) {
  if (!fs.existsSync(envFilePath)) {
    return {};
  }

  const content = fs.readFileSync(envFilePath, 'utf8');
  const parsed = {};

  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const separatorIndex = line.indexOf('=');
    if (separatorIndex <= 0) {
      continue;
    }

    const key = line.slice(0, separatorIndex).trim();
    let value = line.slice(separatorIndex + 1).trim();

    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key) {
      parsed[key] = value;
    }
  }

  return parsed;
}

function parseBoolean(rawValue, name, defaultValue, errors) {
  if (rawValue === undefined || rawValue === '') {
    return defaultValue;
  }

  const normalized = String(rawValue).trim().toLowerCase();
  if (normalized === 'true') {
    return true;
  }
  if (normalized === 'false') {
    return false;
  }

  errors.push(`${name} harus bernilai "true" atau "false".`);
  return defaultValue;
}

function parseInteger(rawValue, name, { defaultValue, min, max }, errors) {
  if (rawValue === undefined || rawValue === '') {
    return defaultValue;
  }

  const normalized = String(rawValue).trim();
  if (!/^\d+$/.test(normalized)) {
    errors.push(`${name} harus berupa bilangan bulat antara ${min} dan ${max}.`);
    return defaultValue;
  }

  const value = Number.parseInt(normalized, 10);
  if (value < min || value > max) {
    errors.push(`${name} harus berada pada rentang ${min} hingga ${max}.`);
    return defaultValue;
  }

  return value;
}

function validateDatabaseUrl(rawValue, errors) {
  if (!rawValue || String(rawValue).trim() === '') {
    errors.push('DATABASE_URL wajib diisi dengan URI koneksi PostgreSQL.');
    return '';
  }

  const trimmed = String(rawValue).trim();
  let parsedUrl;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    errors.push('DATABASE_URL bukan format URI yang valid.');
    return '';
  }

  if (parsedUrl.protocol !== 'postgres:' && parsedUrl.protocol !== 'postgresql:') {
    errors.push('DATABASE_URL harus menggunakan skema postgres:// atau postgresql://.');
    return '';
  }

  const dbName = parsedUrl.pathname.replace(/^\/+/, '');
  if (!parsedUrl.hostname || !dbName) {
    errors.push('DATABASE_URL harus menyertakan host dan nama database.');
    return '';
  }

  return trimmed;
}

function validateJwtSecret(rawValue, nodeEnv, errors) {
  const trimmed = rawValue === undefined ? '' : String(rawValue).trim();
  const minLength = nodeEnv === 'production' || nodeEnv === 'demo' ? 32 : 16;

  if (!trimmed) {
    errors.push(`JWT_ACCESS_SECRET wajib diisi (minimal ${minLength} karakter).`);
    return '';
  }

  if (trimmed.length < minLength) {
    errors.push(`JWT_ACCESS_SECRET minimal ${minLength} karakter untuk environment ${nodeEnv}.`);
    return '';
  }

  return trimmed;
}

/**
 * Memvalidasi seluruh konfigurasi environment saat startup (fail-fast).
 */
export function loadConfig(envSource, options = {}) {
  const { loadDotEnv = envSource === undefined, envFilePath } = options;

  let mergedEnv;
  if (envSource !== undefined) {
    mergedEnv = { ...envSource };
  } else {
    const fileEnv = loadDotEnv ? loadDotEnvFile(envFilePath) : {};
    mergedEnv = { ...fileEnv, ...process.env };
  }

  const errors = [];

  const nodeEnv = String(mergedEnv.NODE_ENV || 'development').trim().toLowerCase();
  if (!ALLOWED_NODE_ENVS.has(nodeEnv)) {
    errors.push(
      `NODE_ENV harus salah satu dari: ${Array.from(ALLOWED_NODE_ENVS).join(', ')}.`,
    );
  }

  const port = parseInteger(
    mergedEnv.PORT,
    'PORT',
    { defaultValue: 3000, min: 1, max: 65535 },
    errors,
  );

  const jsonBodyLimit = String(mergedEnv.JSON_BODY_LIMIT || '100kb').trim();
  if (!SIZE_LIMIT_PATTERN.test(jsonBodyLimit)) {
    errors.push('JSON_BODY_LIMIT harus berformat ukuran yang valid, contoh "100kb" atau "1mb".');
  }

  const databaseUrl = validateDatabaseUrl(mergedEnv.DATABASE_URL, errors);
  const databaseSsl = parseBoolean(mergedEnv.DATABASE_SSL, 'DATABASE_SSL', true, errors);
  const databaseSslRejectUnauthorized = parseBoolean(
    mergedEnv.DATABASE_SSL_REJECT_UNAUTHORIZED,
    'DATABASE_SSL_REJECT_UNAUTHORIZED',
    true,
    errors,
  );
  const poolMax = parseInteger(
    mergedEnv.DATABASE_POOL_MAX,
    'DATABASE_POOL_MAX',
    { defaultValue: 10, min: 1, max: 100 },
    errors,
  );
  const connectionTimeoutMs = parseInteger(
    mergedEnv.DATABASE_CONNECTION_TIMEOUT_MS,
    'DATABASE_CONNECTION_TIMEOUT_MS',
    { defaultValue: 5000, min: 1000, max: 60000 },
    errors,
  );
  const idleTimeoutMs = parseInteger(
    mergedEnv.DATABASE_IDLE_TIMEOUT_MS,
    'DATABASE_IDLE_TIMEOUT_MS',
    { defaultValue: 30000, min: 1000, max: 300000 },
    errors,
  );

  const jwtAccessSecret = validateJwtSecret(mergedEnv.JWT_ACCESS_SECRET, nodeEnv, errors);
  const jwtAccessTtlSeconds = parseInteger(
    mergedEnv.JWT_ACCESS_TTL_SECONDS,
    'JWT_ACCESS_TTL_SECONDS',
    { defaultValue: 900, min: 60, max: 3600 },
    errors,
  );
  const refreshTokenTtlDays = parseInteger(
    mergedEnv.REFRESH_TOKEN_TTL_DAYS,
    'REFRESH_TOKEN_TTL_DAYS',
    { defaultValue: 7, min: 1, max: 30 },
    errors,
  );
  const bcryptCost = parseInteger(
    mergedEnv.BCRYPT_COST,
    'BCRYPT_COST',
    { defaultValue: 12, min: nodeEnv === 'test' ? 4 : 10, max: 15 },
    errors,
  );
  const authRateLimitMax = parseInteger(
    mergedEnv.AUTH_RATE_LIMIT_MAX,
    'AUTH_RATE_LIMIT_MAX',
    { defaultValue: 10, min: 1, max: 1000 },
    errors,
  );
  const authRateLimitWindowSeconds = parseInteger(
    mergedEnv.AUTH_RATE_LIMIT_WINDOW_SECONDS,
    'AUTH_RATE_LIMIT_WINDOW_SECONDS',
    { defaultValue: 60, min: 1, max: 3600 },
    errors,
  );

  const enablePlanSimulation = parseBoolean(
    mergedEnv.ENABLE_PLAN_SIMULATION,
    'ENABLE_PLAN_SIMULATION',
    false,
    errors,
  );

  if (nodeEnv === 'production' && enablePlanSimulation) {
    errors.push(
      'ENABLE_PLAN_SIMULATION wajib bernilai "false" saat NODE_ENV=production sesuai SRS dan kontrak API.',
    );
  }

  if (nodeEnv === 'production' && (!databaseSsl || !databaseSslRejectUnauthorized)) {
    errors.push(
      'DATABASE_SSL dan DATABASE_SSL_REJECT_UNAUTHORIZED wajib bernilai "true" saat NODE_ENV=production.',
    );
  }

  if (errors.length > 0) {
    const error = new Error(
      `Konfigurasi environment tidak valid:\n- ${errors.join('\n- ')}`,
    );
    error.name = 'ConfigValidationError';
    error.details = errors;
    throw error;
  }

  return Object.freeze({
    nodeEnv,
    serviceName: 'savers-api',
    http: Object.freeze({
      port,
      jsonBodyLimit,
    }),
    db: Object.freeze({
      url: databaseUrl,
      ssl: databaseSsl,
      sslRejectUnauthorized: databaseSslRejectUnauthorized,
      poolMax,
      connectionTimeoutMs,
      idleTimeoutMs,
    }),
    auth: Object.freeze({
      jwtAccessSecret,
      jwtAccessTtlSeconds,
      refreshTokenTtlDays,
      bcryptCost,
      rateLimitMax: authRateLimitMax,
      rateLimitWindowSeconds: authRateLimitWindowSeconds,
    }),
    features: Object.freeze({
      enablePlanSimulation,
    }),
  });
}
