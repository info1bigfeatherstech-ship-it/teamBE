const env = require('../../config/env');
const logger = require('../../config/logger');
const attendanceService = require('../../modules/attendance/services/attendance.service');
const { todayInCompany, addDays } = require('../../modules/shifts/utils/shift-time');

const HOUR_MS = 60 * 60 * 1000;
// Covers yesterday's night shift and any day missed while the server was down briefly.
const LOOKBACK_DAYS = 2;

let running = false;

async function runAttendanceClose(now = new Date()) {
  if (running) {
    return null;
  }
  running = true;
  try {
    const today = todayInCompany(now);
    return await attendanceService.calculate({ from: addDays(today, -LOOKBACK_DAYS), to: today }, now);
  } catch (error) {
    logger.error('Attendance close job failed', { reason: error.message, stack: error.stack });
    return null;
  } finally {
    running = false;
  }
}

/** Runs at startup and hourly. Safe on several instances because each day is upserted under a row lock. */
function scheduleAttendanceClose() {
  if (!env.attendance.jobEnabled) {
    return null;
  }
  runAttendanceClose();
  const timer = setInterval(runAttendanceClose, HOUR_MS);
  timer.unref();
  return timer;
}

module.exports = {
  runAttendanceClose,
  scheduleAttendanceClose,
};
