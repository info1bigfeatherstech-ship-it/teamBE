const env = require('../../../config/env');
const { shiftLengthMinutes, weekdayOf, toDateOnly, addDays } = require('../../shifts/utils/shift-time');
const { officeDayStart } = require('../../punches/utils/punch-time');
const {
  ATTENDANCE_STATUS,
  PUNCH_TIMELINE_TYPE,
  REPEAT_PUNCH_WINDOW_MS,
} = require('../constants/attendance.constants');

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * MINUTE_MS;

const DEFAULT_ATTENDANCE_POLICY = {
  fullDayPercent: env.attendance.fullDayPercent,
  halfDayPercent: env.attendance.halfDayPercent,
  shortDayEnabled: false,
  shortDayPercent: 25,
  shortDayCredit: 0.75,
  breakRule: 'HALF_SHIFT',
  repeatPunchMinutes: 1,
  singlePunchStatus: 'MISSING_PUNCH',
};

function resolvePolicy(policy = {}) {
  return { ...DEFAULT_ATTENDANCE_POLICY, ...policy };
}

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

/** The last punch, unless it is only a repeat of the first one. */
function findLastDistinctPunch(times, repeatPunchMinutes = 1) {
  if (!times.length) {
    return null;
  }
  const first = times[0];
  const last = times[times.length - 1];
  if (times.length === 1 || last.getTime() === first.getTime()) {
    return null;
  }
  const windowMs = Math.max(Number(repeatPunchMinutes) || 0, 0) * MINUTE_MS;
  return last.getTime() - first.getTime() >= windowMs ? last : null;
}

/**
 * Lists the day's punches in order. Machines do not say whether a punch is in or out,
 * so only the first and last punches get a role. The last punch becomes CHECK_OUT
 * only after the shift has ended.
 */
function buildPunchTimeline(punches, { isFinalized = false, policy } = {}) {
  const resolved = resolvePolicy(policy);
  const sorted = punches
    .map((punch) => ({ ...punch, punchedAt: new Date(punch.punchedAt) }))
    .sort((a, b) => a.punchedAt - b.punchedAt);
  const lastPunchAt = findLastDistinctPunch(
    sorted.map((punch) => punch.punchedAt),
    resolved.repeatPunchMinutes
  );

  return sorted.map((punch, index) => {
    let type = PUNCH_TIMELINE_TYPE.MIDDLE;
    if (index === 0) {
      type = PUNCH_TIMELINE_TYPE.CHECK_IN;
    } else if (lastPunchAt && index === sorted.length - 1) {
      type = isFinalized ? PUNCH_TIMELINE_TYPE.CHECK_OUT : PUNCH_TIMELINE_TYPE.LATEST;
    }
    return {
      punchId: punch.id,
      punchedAt: punch.punchedAt,
      type,
      gapMinutes: index === 0 ? null : minutesBetween(sorted[index - 1].punchedAt, punch.punchedAt),
      method: punch.method,
      source: punch.source,
    };
  });
}

function workedMinutesFor(checkInAt, lastPunchAt, shift, length, breakRule) {
  if (!lastPunchAt) {
    return 0;
  }
  const span = minutesBetween(checkInAt, lastPunchAt);
  if (breakRule === 'NEVER' || span <= shift.breakMinutes) {
    return span;
  }
  if (breakRule === 'ALWAYS') {
    return span - shift.breakMinutes;
  }
  // HALF_SHIFT: break is taken only when the employee stayed at least half of the shift.
  const deductBreak = span >= length / 2 && span > shift.breakMinutes;
  return deductBreak ? span - shift.breakMinutes : span;
}

function thresholdMinutes(scheduledMinutes, percent) {
  return Math.ceil((scheduledMinutes * percent) / 100);
}

function leaveCreditMinutes(leave) {
  if (leave?.dayPart === 'HOURLY' && Number(leave.hours) > 0) {
    return Math.round(Number(leave.hours) * 60);
  }
  return 0;
}

function statusWithoutPunch(leave) {
  if (!leave) {
    return ATTENDANCE_STATUS.ABSENT;
  }
  if (leave.dayPart === 'FULL') {
    return ATTENDANCE_STATUS.LEAVE;
  }
  if (leave.dayPart === 'SHORT' || leave.dayPart === 'HOURLY') {
    return ATTENDANCE_STATUS.SHORT_DAY;
  }
  return ATTENDANCE_STATUS.HALF_DAY;
}

function classifyWorkedDay(countedMinutes, scheduledMinutes, policy) {
  if (countedMinutes >= thresholdMinutes(scheduledMinutes, policy.fullDayPercent)) {
    return ATTENDANCE_STATUS.PRESENT;
  }
  if (countedMinutes >= thresholdMinutes(scheduledMinutes, policy.halfDayPercent)) {
    return ATTENDANCE_STATUS.HALF_DAY;
  }
  if (
    policy.shortDayEnabled &&
    countedMinutes >= thresholdMinutes(scheduledMinutes, policy.shortDayPercent)
  ) {
    return ATTENDANCE_STATUS.SHORT_DAY;
  }
  return ATTENDANCE_STATUS.ABSENT;
}

/**
 * Builds one attendance day from the punches that belong to this shift date.
 * Returns null when the shift has not started and nobody has punched yet.
 */
function calculateAttendanceDay({ date, shift, punches, leave: approvedLeave = null, holiday = null, now = new Date(), policy = env.attendance }) {
  const resolved = resolvePolicy(policy);
  const { start, end, length } = shiftWindow(date, shift);
  const scheduledMinutes = length - shift.breakMinutes;
  const isWeeklyOff = shift.weeklyOffDays.includes(weekdayOf(date));
  // A holiday is a day off like a weekly off, and leave is never charged on it.
  const isDayOff = isWeeklyOff || Boolean(holiday);
  const leave = holiday ? null : approvedLeave;

  const times = punches.map((punch) => new Date(punch.punchedAt)).sort((a, b) => a - b);
  const checkInAt = times[0] || null;
  const lastDistinctPunchAt = findLastDistinctPunch(times, resolved.repeatPunchMinutes);

  if (!checkInAt && now < start && !leave) {
    return null;
  }

  const workedMinutes = workedMinutesFor(checkInAt, lastDistinctPunchAt, shift, length, resolved.breakRule);
  const countedMinutes = workedMinutes + leaveCreditMinutes(leave);
  const shiftOver = now >= end;
  const checkOutAt = shiftOver ? lastDistinctPunchAt : null;

  let lateMinutes = 0;
  let earlyLeaveMinutes = 0;
  if (!isDayOff && checkInAt) {
    const late = minutesBetween(start, checkInAt);
    lateMinutes = late > shift.graceMinutes ? late : 0;
  }
  if (!isDayOff && checkOutAt) {
    earlyLeaveMinutes = Math.max(minutesBetween(checkOutAt, end), 0);
  }

  let status;
  if (isWeeklyOff) {
    status = ATTENDANCE_STATUS.WEEKLY_OFF;
  } else if (holiday) {
    status = ATTENDANCE_STATUS.HOLIDAY;
  } else if (leave && !checkInAt) {
    status = statusWithoutPunch(leave);
  } else if (!shiftOver) {
    status = ATTENDANCE_STATUS.IN_PROGRESS;
  } else if (!checkInAt) {
    status = ATTENDANCE_STATUS.ABSENT;
  } else if (!checkOutAt) {
    status = ATTENDANCE_STATUS[resolved.singlePunchStatus] || ATTENDANCE_STATUS.MISSING_PUNCH;
  } else {
    status = classifyWorkedDay(countedMinutes, scheduledMinutes, resolved);
  }

  // Partial leave covers the unworked part when punches alone would mark the day absent.
  if (leave && leave.dayPart !== 'FULL' && shiftOver && checkOutAt && status === ATTENDANCE_STATUS.ABSENT && workedMinutes > 0) {
    status = leave.dayPart === 'SHORT' || leave.dayPart === 'HOURLY' ? ATTENDANCE_STATUS.SHORT_DAY : ATTENDANCE_STATUS.HALF_DAY;
  }

  return {
    shiftId: shift.id,
    status,
    isWeeklyOff,
    checkInAt,
    checkOutAt,
    lastPunchAt: times[times.length - 1] || null,
    shiftEndsAt: end,
    isFinalized: shiftOver,
    punchCount: times.length,
    scheduledMinutes: isDayOff ? 0 : scheduledMinutes,
    workedMinutes,
    lateMinutes,
    earlyLeaveMinutes: status === ATTENDANCE_STATUS.LEAVE ? 0 : earlyLeaveMinutes,
    leaveRequestId: leave?.id || null,
    leaveDayPart: leave?.dayPart || null,
    holidayId: holiday?.id || null,
    calculatedAt: now,
  };
}

module.exports = {
  calculateAttendanceDay,
  buildPunchTimeline,
  findLastDistinctPunch,
  shiftWindow,
  daysInRange,
  eachDate,
  monthRange,
  DEFAULT_ATTENDANCE_POLICY,
};
