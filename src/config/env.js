const dotenv = require('dotenv');

dotenv.config({ quiet: true });

function toBoolean(value, fallback = false) {
  if (value === undefined || value === null || value === '') {
    return fallback;
  }

  return ['true', '1', 'yes', 'on'].includes(String(value).toLowerCase());
}

function toNumber(value, fallback) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

const DURATION_UNITS_MS = { s: 1000, m: 60 * 1000, h: 60 * 60 * 1000, d: 24 * 60 * 60 * 1000 };

function toDurationMs(value, fallback) {
  const [, amount, unit] = /^(\d+)([smhd])$/.exec(value || '') || /^(\d+)([smhd])$/.exec(fallback);
  return Number(amount) * DURATION_UNITS_MS[unit];
}

function toPositiveInt(value, fallback) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : fallback;
}

function toPositiveDurationMs(value, fallback) {
  return toDurationMs(value, fallback) || toDurationMs(fallback, fallback);
}

/** Returns an http(s) base URL without a trailing slash, or '' when unusable. */
function toAppUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.search || url.hash || url.username || url.password) {
      return '';
    }
    return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function readMailEnv(isProduction) {
  const host = (process.env.SMTP_HOST || '').trim();
  const port = toPositiveInt(process.env.SMTP_PORT, 587);
  const user = process.env.SMTP_USER || '';
  const from = (process.env.MAIL_FROM || '').trim();

  return {
    host,
    port,
    secure: toBoolean(process.env.SMTP_SECURE, port === 465),
    user,
    pass: process.env.SMTP_PASS || '',
    from: from || (isProduction ? '' : user || 'no-reply@localhost'),
    // Production must name its public address; a guessed one would leak or break reset links.
    appUrl: toAppUrl(process.env.APP_URL || (isProduction ? '' : 'http://localhost:5173')),
  };
}

function readEnv() {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  const required = ['DATABASE_URL', 'JWT_ACCESS_SECRET', 'JWT_REFRESH_SECRET', 'COOKIE_SECRET'];

  if (isProduction) {
    const missing = required.filter((key) => !process.env[key]);
    if (missing.length > 0) {
      throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
    }
  }

  return {
    nodeEnv,
    isProduction,
    isDevelopment: nodeEnv === 'development',
    appName: process.env.APP_NAME || 'Team Centro',
    port: toNumber(process.env.PORT, 4000),
    apiPrefix: process.env.API_PREFIX || '/api/v1',
    trustProxy: toBoolean(process.env.TRUST_PROXY, isProduction),
    databaseUrl: process.env.DATABASE_URL || '',
    appDbRole: process.env.APP_DB_ROLE === '' ? '' : process.env.APP_DB_ROLE || 'team_centro_app',
    corsOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
    cookieSecret: process.env.COOKIE_SECRET || 'dev-cookie-secret',
    logLevel: process.env.LOG_LEVEL || (isProduction ? 'info' : 'debug'),
    jwt: {
      accessSecret: process.env.JWT_ACCESS_SECRET || 'dev-access-secret',
      refreshSecret: process.env.JWT_REFRESH_SECRET || 'dev-refresh-secret',
      accessExpiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
      refreshExpiresInMs: toDurationMs(process.env.JWT_REFRESH_EXPIRES_IN, '7d'),
    },
    auth: {
      sessionMaxLifetimeMs: toDurationMs(process.env.SESSION_MAX_LIFETIME, '30d'),
      temporaryPasswordLifetimeMs: toDurationMs(process.env.TEMPORARY_PASSWORD_EXPIRES_IN, '7d'),
    },
    passwordReset: {
      expiresInMs: toPositiveDurationMs(process.env.PASSWORD_RESET_EXPIRES_IN, '30m'),
      cooldownMs: toDurationMs(process.env.PASSWORD_RESET_COOLDOWN, '60s'),
      maxPerHour: toPositiveInt(process.env.PASSWORD_RESET_MAX_PER_HOUR, 5),
    },
    mail: readMailEnv(isProduction),
    redis: {
      enabled: toBoolean(process.env.REDIS_ENABLED, true),
      required: toBoolean(process.env.REDIS_REQUIRED, isProduction),
      url: process.env.REDIS_URL || 'redis://127.0.0.1:6379',
      keyPrefix: process.env.REDIS_KEY_PREFIX || 'teamcentro:',
    },
    rateLimit: {
      windowMs: toNumber(process.env.RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
      max: toNumber(process.env.RATE_LIMIT_MAX, 300),
      authMax: toNumber(process.env.RATE_LIMIT_AUTH_MAX, 20),
      forgotPasswordMax: toPositiveInt(process.env.RATE_LIMIT_FORGOT_PASSWORD_MAX, 10),
      resetPasswordMax: toPositiveInt(process.env.RATE_LIMIT_RESET_PASSWORD_MAX, 20),
    },
    upload: {
      dir: process.env.UPLOAD_DIR || 'uploads',
      maxFileSizeMb: toNumber(process.env.UPLOAD_MAX_FILE_SIZE_MB, 5),
      maxFiles: toNumber(process.env.UPLOAD_MAX_FILES, 5),
    },
    bodyLimit: process.env.BODY_LIMIT || '1mb',
    shutdownTimeoutMs: toNumber(process.env.SHUTDOWN_TIMEOUT_MS, 10000),
  };
}

function readAttendanceEnv() {
  const fullDayPercent = toNumber(process.env.ATTENDANCE_FULL_DAY_PERCENT, 75);
  const halfDayPercent = toNumber(process.env.ATTENDANCE_HALF_DAY_PERCENT, 40);

  if (fullDayPercent <= 0 || fullDayPercent > 100 || halfDayPercent <= 0 || halfDayPercent >= fullDayPercent) {
    throw new Error(
      'ATTENDANCE_HALF_DAY_PERCENT must be above 0 and below ATTENDANCE_FULL_DAY_PERCENT, which can be at most 100'
    );
  }

  return {
    fullDayPercent,
    halfDayPercent,
    jobEnabled: toBoolean(process.env.ATTENDANCE_JOB_ENABLED, true),
  };
}

const env = { ...readEnv(), attendance: readAttendanceEnv() };

module.exports = env;
