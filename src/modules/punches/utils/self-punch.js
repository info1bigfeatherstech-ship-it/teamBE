const { findLastDistinctPunch } = require('../../attendance/utils/attendance-calculator');
const { SELF_CHECK_OUT_MIN_GAP_MINUTES } = require('../constants/punches.constants');

const MINUTE_MS = 60 * 1000;

/**
 * Reads the self check-in state from the counted punches of one shift date.
 * Attendance uses the first and last punch, so a later check-out moves the
 * check-out time forward.
 */
function selfPunchState(punches, repeatPunchMinutes) {
  const times = punches.map((punch) => new Date(punch.punchedAt)).sort((a, b) => a - b);
  if (times.length === 0) {
    return { state: 'NOT_CHECKED_IN', nextAction: 'CHECK_IN', checkInAt: null, checkOutAt: null, checkOutAvailableAt: null };
  }
  const checkOutAt = findLastDistinctPunch(times, repeatPunchMinutes);
  const gapMinutes = Math.max(Number(repeatPunchMinutes) || 0, SELF_CHECK_OUT_MIN_GAP_MINUTES);
  return {
    state: checkOutAt ? 'CHECKED_OUT' : 'CHECKED_IN',
    nextAction: checkOutAt ? null : 'CHECK_OUT',
    checkInAt: times[0],
    checkOutAt,
    checkOutAvailableAt: new Date(times[times.length - 1].getTime() + gapMinutes * MINUTE_MS),
  };
}

/** Returns null when the action is allowed, otherwise a failure result. */
function checkSelfAction(action, punches, repeatPunchMinutes, now) {
  const current = selfPunchState(punches, repeatPunchMinutes);
  if (action === 'CHECK_IN') {
    return current.checkInAt ? { status: 'already_checked_in' } : null;
  }
  if (!current.checkInAt) {
    return { status: 'not_checked_in' };
  }
  if (now < current.checkOutAvailableAt) {
    return { status: 'too_soon', availableAt: current.checkOutAvailableAt };
  }
  return null;
}

module.exports = { selfPunchState, checkSelfAction };
