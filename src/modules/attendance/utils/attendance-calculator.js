const env = require('../../../config/env');
const { shiftLengthMinutes, weekdayOf, toDateOnly, addDays } = require('../../shifts/utils/shift-time');
const { officeDayStart } = require('../../punches/utils/punch-time');
const { ATTENDANCE_STATUS, REPEAT_PUNCH_WINDOW_MS } = require('../constants/attendance.constants');

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

function minutesBetween(from, to) {
  return Math.floor((to.getTime() - from.getTime()) / MINUTE_MS);
}

function shiftWindow(date, shift) {
  const [hours, minutes] = shift.startTime.split(':').map(Number);
  const start = new Date(officeDayStart(date).getTime() + (hours * 60 + minutes) * MINUTE_MS);
  const length = shiftLengthMinutes(shift.startTime, shift.endTime);
  return { start, end: new Date(start.getTime() + length * MINUTE_MS), length };
}

function daysInRange(from, to) {
  return Math.round((toDateOnly(to) - toDateOnly(from)) / DAY_MS) + 1;
}

function eachDate(from, to) {
  const dates = [];
  for (let date = from; date <= to; date = addDays(date, 1)) {
    dates.push(date);
  }
  return dates;
}

function monthRange(month) {
  const from = `${month}-01`;
  const [year, monthNumber] = month.split('-').map(Number);
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate();
  return { from, to: `${month}-${String(lastDay).padStart(2, '0')}` };
}

function workedMinutesFor(checkInAt, checkOutAt, shift, length) {
  if (!checkOutAt) {
    return 0;
  }
  const span = minutesBetween(checkInAt, checkOutAt);
  // Break is taken only when the employee stayed at least half of the shift.
  const deductBreak = span >= length / 2 && span > shift.breakMinutes;
  return deductBreak ? span - shift.breakMinutes : span;
}

function thresholdMinutes(scheduledMinutes, percent) {
  return Math.ceil((scheduledMinutes * percent) / 100);
}

/**
 * Builds one attendance day from the punches that belong to this shift date.
 * Returns null when the shift has not started and nobody has punched yet.
 */
function calculateAttendanceDay({ date, shift, punches, now = new Date(), policy = env.attendance }) {
  const { start, end, length } = shiftWindow(date, shift);
  const scheduledMinutes = length - shift.breakMinutes;
  const isWeeklyOff = shift.weeklyOffDays.includes(weekdayOf(date));

  const times = punches.map((punch) => new Date(punch.punchedAt)).sort((a, b) => a - b);
  const checkInAt = times[0] || null;
  const last = times[times.length - 1] || null;
  const checkOutAt =
    checkInAt && last.getTime() - checkInAt.getTime() >= REPEAT_PUNCH_WINDOW_MS ? last : null;

  if (!checkInAt && now < start) {
    return null;
  }

  const workedMinutes = workedMinutesFor(checkInAt, checkOutAt, shift, length);
  const shiftOver = now >= end;

  let lateMinutes = 0;
  let earlyLeaveMinutes = 0;
  if (!isWeeklyOff && checkInAt) {
    const late = minutesBetween(start, checkInAt);
    lateMinutes = late > shift.graceMinutes ? late : 0;
  }
  if (!isWeeklyOff && checkOutAt && shiftOver) {
    earlyLeaveMinutes = Math.max(minutesBetween(checkOutAt, end), 0);
  }

  let status;
  if (isWeeklyOff) {
    status = ATTENDANCE_STATUS.WEEKLY_OFF;
  } else if (!shiftOver) {
    status = ATTENDANCE_STATUS.IN_PROGRESS;
  } else if (!checkInAt) {
    status = ATTENDANCE_STATUS.ABSENT;
  } else if (!checkOutAt) {
    status = ATTENDANCE_STATUS.MISSING_PUNCH;
  } else if (workedMinutes >= thresholdMinutes(scheduledMinutes, policy.fullDayPercent)) {
    status = ATTENDANCE_STATUS.PRESENT;
  } else if (workedMinutes >= thresholdMinutes(scheduledMinutes, policy.halfDayPercent)) {
    status = ATTENDANCE_STATUS.HALF_DAY;
  } else {
    status = ATTENDANCE_STATUS.ABSENT;
  }

  return {
    shiftId: shift.id,
    status,
    isWeeklyOff,
    checkInAt,
    checkOutAt,
    punchCount: times.length,
    scheduledMinutes: isWeeklyOff ? 0 : scheduledMinutes,
    workedMinutes,
    lateMinutes,
    earlyLeaveMinutes,
    calculatedAt: now,
  };
}

module.exports = {
  calculateAttendanceDay,
  shiftWindow,
  daysInRange,
  eachDate,
  monthRange,
};
