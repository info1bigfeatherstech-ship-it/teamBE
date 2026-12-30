const { COMPANY_TIME_ZONE } = require('../../modules/shifts/constants/shifts.constants');
const { getTenant } = require('../tenant/context');

const DEFAULT_TIME_ZONE = COMPANY_TIME_ZONE;

function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.trim() === '') {
    return false;
  }
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timeZone.trim() });
    return true;
  } catch {
    return false;
  }
}

/** Active company timezone, or the product default when no company login is active. */
function getCompanyTimeZone() {
  const timeZone = getTenant()?.timezone;
  return isValidTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE;
}

function zonedParts(instant, timeZone) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(instant);

  const values = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      values[part.type] = part.value;
    }
  }

  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: values.hour === '24' ? 0 : Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function getTimeZoneOffsetMs(instant, timeZone) {
  const parts = zonedParts(instant, timeZone);
  // Timezone offsets are whole minutes, so milliseconds stay the same as the instant.
  const asUtc =
    Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) +
    instant.getUTCMilliseconds();
  return asUtc - instant.getTime();
}

/**
 * Converts a wall-clock time in `timeZone` to the matching UTC instant.
 * Two offset passes cover daylight-saving transitions.
 */
function zonedLocalToUtc(dateOnly, timeHms, timeZone = getCompanyTimeZone()) {
  const millis = timeHms.includes('.') ? timeHms : `${timeHms}.000`;
  const wanted = Date.parse(`${dateOnly}T${millis}Z`);
  if (Number.isNaN(wanted)) {
    throw new Error(`Invalid zoned datetime ${dateOnly} ${timeHms}`);
  }

  let utc = wanted - getTimeZoneOffsetMs(new Date(wanted), timeZone);
  utc = wanted - getTimeZoneOffsetMs(new Date(utc), timeZone);
  return new Date(utc);
}

function officeDateInTimeZone(instant, timeZone = getCompanyTimeZone()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(instant);
}

function officeTimeInTimeZone(instant, timeZone = getCompanyTimeZone()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);

  const hour = parts.find((part) => part.type === 'hour').value;
  const minute = parts.find((part) => part.type === 'minute').value;
  return `${hour === '24' ? '00' : hour}:${minute}`;
}

module.exports = {
  DEFAULT_TIME_ZONE,
  isValidTimeZone,
  getCompanyTimeZone,
  zonedLocalToUtc,
  officeDateInTimeZone,
  officeTimeInTimeZone,
};
