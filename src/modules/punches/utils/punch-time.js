const { addDays, toMinutes, shiftLengthMinutes, isRealDate } = require('../../shifts/utils/shift-time');
const {
  getCompanyTimeZone,
  zonedLocalToUtc,
  officeDateInTimeZone,
  officeTimeInTimeZone,
} = require('../../../common/utils/timezone');

const DAY_MINUTES = 24 * 60;
/** How long after a shift ends a checkout can still belong to that shift. */
const CHECKOUT_WINDOW_MINUTES = 120;

function officeDateOf(instant) {
  return officeDateInTimeZone(instant, getCompanyTimeZone());
}

function officeTimeOf(instant) {
  return officeTimeInTimeZone(instant, getCompanyTimeZone());
}

function officeDayStart(dateOnly) {
  return zonedLocalToUtc(dateOnly, '00:00:00.000', getCompanyTimeZone());
}

function officeDayEnd(dateOnly) {
  return zonedLocalToUtc(dateOnly, '23:59:59.999', getCompanyTimeZone());
}

function parsePunchedAt(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value;
  }
  if (typeof value !== 'string' || !isRealDate(value.slice(0, 10))) {
    return null;
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * A punch belongs to today's shift unless it falls inside yesterday's shift or its
 * checkout window. The window ends halfway to today's shift start at the latest.
 */
function resolveShiftDate({ officeDate, officeTime, todayAssignment, yesterdayAssignment }) {
  if (yesterdayAssignment) {
    const previous = yesterdayAssignment.shift;
    const previousEnd = toMinutes(previous.startTime) + shiftLengthMinutes(previous.startTime, previous.endTime);
    const punch = DAY_MINUTES + toMinutes(officeTime);
    let limit = previousEnd + CHECKOUT_WINDOW_MINUTES;

    if (todayAssignment) {
      const todayStart = DAY_MINUTES + toMinutes(todayAssignment.shift.startTime);
      limit = todayStart <= previousEnd
        ? previousEnd
        : Math.min(limit, previousEnd + Math.floor((todayStart - previousEnd) / 2));
    }

    if (punch <= limit) {
      return { shiftDate: addDays(officeDate, -1), assignment: yesterdayAssignment };
    }
  }

  if (todayAssignment) {
    return { shiftDate: officeDate, assignment: todayAssignment };
  }

  return null;
}

module.exports = {
  officeDateOf,
  officeTimeOf,
  officeDayStart,
  officeDayEnd,
  parsePunchedAt,
  resolveShiftDate,
};
