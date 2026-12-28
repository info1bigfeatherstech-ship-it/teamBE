const { COMPANY_TIME_ZONE } = require('../constants/shifts.constants');

function toMinutes(time) {
  const [hours, minutes] = time.split(':').map(Number);
  return hours * 60 + minutes;
}

function crossesMidnight(startTime, endTime) {
  return toMinutes(endTime) < toMinutes(startTime);
}

function shiftLengthMinutes(startTime, endTime) {
  const start = toMinutes(startTime);
  const end = toMinutes(endTime);
  return end > start ? end - start : 24 * 60 - start + end;
}

function isRealDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function toDateOnly(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function formatDateOnly(value) {
  if (!value) {
    return null;
  }
  if (typeof value === 'string') {
    return value.slice(0, 10);
  }

  const date = value instanceof Date ? value : new Date(value);
  // Prisma DATE values are UTC midnight. node-pg DATE values are local midnight.
  if (
    date.getUTCHours() === 0 &&
    date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 &&
    date.getUTCMilliseconds() === 0
  ) {
    return date.toISOString().slice(0, 10);
  }

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function addDays(dateOnly, days) {
  const date = toDateOnly(dateOnly);
  date.setUTCDate(date.getUTCDate() + days);
  return formatDateOnly(date);
}

/** Calendar date in the office timezone, as YYYY-MM-DD. */
function todayInCompany(now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: COMPANY_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

function weekdayOf(dateOnly) {
  return toDateOnly(dateOnly).getUTCDay();
}

module.exports = {
  toMinutes,
  crossesMidnight,
  shiftLengthMinutes,
  isRealDate,
  toDateOnly,
  formatDateOnly,
  addDays,
  todayInCompany,
  weekdayOf,
};
