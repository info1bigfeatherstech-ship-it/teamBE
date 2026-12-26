const fs = require('fs');
const path = require('path');
const winston = require('winston');
const DailyRotateFile = require('winston-daily-rotate-file');
const env = require('./env');

const logsDir = path.join(process.cwd(), 'logs');

if (!fs.existsSync(logsDir)) {
  fs.mkdirSync(logsDir, { recursive: true });
}

const LEVEL_COLORS = {
  error: '\x1b[31m',
  warn: '\x1b[33m',
  info: '\x1b[32m',
  http: '\x1b[36m',
  debug: '\x1b[90m',
};

const RESET = '\x1b[0m';
const HIDDEN_META_KEYS = new Set(['timestamp', 'level', 'message', 'service', 'stack', 'splat']);

function formatTime(timestamp) {
  const date = timestamp ? new Date(timestamp) : new Date();
  return date.toLocaleTimeString('en-GB', { hour12: false });
}

function formatMeta(info) {
  const extras = Object.entries(info)
    .filter(([key, value]) => !HIDDEN_META_KEYS.has(key) && value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `${key}=${typeof value === 'object' ? JSON.stringify(value) : value}`);

  return extras.length > 0 ? `  ${extras.join('  ')}` : '';
}

const consoleFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.printf((info) => {
    const time = formatTime(info.timestamp);
    const levelName = String(info.level || 'info').toUpperCase().padEnd(5, ' ');
    const color = LEVEL_COLORS[info.level] || '';
    const coloredLevel = env.isProduction ? levelName : `${color}${levelName}${RESET}`;
    const stack = info.level === 'error' && info.stack && !env.isProduction ? `\n${info.stack}` : '';

    return `${time}  ${coloredLevel}  ${info.message}${formatMeta(info)}${stack}`;
  })
);

const jsonFormat = winston.format.combine(
  winston.format.timestamp(),
  winston.format.errors({ stack: true }),
  winston.format.json()
);

const logger = winston.createLogger({
  levels: {
    error: 0,
    warn: 1,
    info: 2,
    http: 3,
    debug: 4,
  },
  level: env.logLevel,
  defaultMeta: { service: 'team-centro-backend' },
  transports: [
    new winston.transports.Console({
      format: env.isProduction ? jsonFormat : consoleFormat,
    }),
    new DailyRotateFile({
      dirname: logsDir,
      filename: 'app-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      maxFiles: '14d',
      format: jsonFormat,
    }),
    new DailyRotateFile({
      dirname: logsDir,
      filename: 'error-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      level: 'error',
      maxFiles: '30d',
      format: jsonFormat,
    }),
  ],
  exitOnError: false,
});

winston.addColors({
  error: 'red',
  warn: 'yellow',
  info: 'green',
  http: 'cyan',
  debug: 'gray',
});

module.exports = logger;
