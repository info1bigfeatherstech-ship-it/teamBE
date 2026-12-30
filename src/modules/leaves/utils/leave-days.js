const { weekdayOf, addDays, formatDateOnly } = require('../../shifts/utils/shift-time');
const { SINGLE_DAY_PARTS } = require('../constants/leaves.constants');

const DEFAULT_LEAVE_POLICY = {
  halfDayCharge: 0.5,
  shortCharge: 0.25,
};

function roundDays(value) {
  return Math.round(Number(value) * 100) / 100;
}

function assignmentOn(assignments, date) {
  return assignments.find((assignment) => {
    const from = formatDateOnly(assignment.effectiveFrom);
    const to = formatDateOnly(assignment.effectiveTo);
    return from <= date && (!to || to >= date);
  });
}

function scheduledMinutesOf(shift) {
  if (!shift) {
    return 0;
  }
  const [startHour, startMinute] = shift.startTime.split(':').map(Number);
  const [endHour, endMinute] = shift.endTime.split(':').map(Number);
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  const length = end > start ? end - start : 24 * 60 - start + end;
  return Math.max(length - (shift.breakMinutes || 0), 1);
}

function chargeForDay({ dayPart, hours, shift, policy }) {
  if (dayPart === 'FULL') {
    return 1;
  }
  if (dayPart === 'FIRST_HALF' || dayPart === 'SECOND_HALF') {
    return policy.halfDayCharge;
  }
  if (dayPart === 'SHORT') {
    return policy.shortCharge;
  }
  if (dayPart === 'HOURLY') {
    const scheduledHours = scheduledMinutesOf(shift) / 60;
    return roundDays(Number(hours) / scheduledHours);
  }
  return 1;
}

/**
 * Counts chargeable leave days. Weekly offs are skipped.
 * Half-day, short, and hourly requests must fall on one working day.
 */
function countLeaveDays({ from, to, dayPart, hours = null, assignments, policy = DEFAULT_LEAVE_POLICY }) {
  const byYear = {};
  let days = 0;
  let workingDays = 0;

  for (let date = from; date <= to; date = addDays(date, 1)) {
    const assignment = assignmentOn(assignments, date);
    if (!assignment) {
      return { status: 'no_shift', date };
    }
    if (assignment.shift.weeklyOffDays.includes(weekdayOf(date))) {
      continue;
    }

    if (dayPart === 'HOURLY') {
      const scheduledHours = scheduledMinutesOf(assignment.shift) / 60;
      if (!(Number(hours) > 0) || Number(hours) > scheduledHours) {
        return { status: 'invalid_hourly', scheduledHours };
      }
    }

    const charge = chargeForDay({ dayPart, hours, shift: assignment.shift, policy });
    if (charge <= 0) {
      return { status: 'invalid_hourly' };
    }
    days = roundDays(days + charge);
    workingDays += 1;
    const year = Number(date.slice(0, 4));
    byYear[year] = roundDays((byYear[year] || 0) + charge);
  }

  if (days === 0) {
    return { status: 'no_working_day' };
  }
  if (SINGLE_DAY_PARTS.includes(dayPart) && (from !== to || workingDays !== 1)) {
    return { status: dayPart === 'HOURLY' ? 'invalid_hourly' : dayPart === 'SHORT' ? 'invalid_short' : 'invalid_half_day' };
  }
  return { status: 'ok', days, byYear };
}

function rangesOverlap(aFrom, aTo, bFrom, bTo) {
  return aFrom <= bTo && bFrom <= aTo;
}

function halfDaysConflict(left, right) {
  if (!rangesOverlap(left.fromDate, left.toDate, right.fromDate, right.toDate)) {
    return false;
  }
  if (left.dayPart === 'FULL' || right.dayPart === 'FULL') {
    return true;
  }
  if (left.dayPart === 'SHORT' || right.dayPart === 'SHORT' || left.dayPart === 'HOURLY' || right.dayPart === 'HOURLY') {
    return true;
  }
  return left.dayPart === right.dayPart;
}

module.exports = {
  countLeaveDays,
  rangesOverlap,
  halfDaysConflict,
  scheduledMinutesOf,
  roundDays,
};
