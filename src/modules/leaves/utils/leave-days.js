const { weekdayOf, addDays, formatDateOnly } = require('../../shifts/utils/shift-time');

function assignmentOn(assignments, date) {
  return assignments.find((assignment) => {
    const from = formatDateOnly(assignment.effectiveFrom);
    const to = formatDateOnly(assignment.effectiveTo);
    return from <= date && (!to || to >= date);
  });
}

/**
 * Counts chargeable leave days. Weekly offs are skipped.
 * A half-day request must fall on one working day.
 */
function countLeaveDays({ from, to, dayPart, assignments }) {
  const byYear = {};
  let days = 0;

  for (let date = from; date <= to; date = addDays(date, 1)) {
    const assignment = assignmentOn(assignments, date);
    if (!assignment) {
      return { status: 'no_shift', date };
    }
    if (assignment.shift.weeklyOffDays.includes(weekdayOf(date))) {
      continue;
    }
    const charge = dayPart === 'FULL' ? 1 : 0.5;
    days += charge;
    const year = Number(date.slice(0, 4));
    byYear[year] = (byYear[year] || 0) + charge;
  }

  if (days === 0) {
    return { status: 'no_working_day' };
  }
  if (dayPart !== 'FULL' && (from !== to || days !== 0.5)) {
    return { status: 'invalid_half_day' };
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
  return left.dayPart === right.dayPart;
}

module.exports = {
  countLeaveDays,
  rangesOverlap,
  halfDaysConflict,
};
