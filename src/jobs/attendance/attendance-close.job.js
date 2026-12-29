const env = require('../../config/env');
const logger = require('../../config/logger');
const attendanceService = require('../../modules/attendance/services/attendance.service');
const { todayInCompany, addDays } = require('../../modules/shifts/utils/shift-time');
const { runWithRlsBypass } = require('../../common/tenant/context');

const HOUR_MS = 60 * 60 * 1000;
const FINALIZE_INTERVAL_MS = 5 * 60 * 1000;
// Covers yesterday's night shift and any day missed while the server was down briefly.
const LOOKBACK_DAYS = 2;

function guarded(name, task) {
  let running = false;
  return async function run() {
    if (running) {
      return null;
    }
    running = true;
    try {
      return await runWithRlsBypass(task);
    } catch (error) {
      logger.error(`${name} failed`, { reason: error.message, stack: error.stack });
      return null;
    } finally {
      running = false;
    }
  };
}

const runAttendanceClose = guarded('Attendance close job', () => {
  const today = todayInCompany();
  return attendanceService.calculate({
    from: addDays(today, -LOOKBACK_DAYS),
    to: today,
    skipClosedMonths: true,
  });
});

const runAttendanceFinalize = guarded('Attendance finalize job', async () => {
  const result = await attendanceService.finalizeEndedShifts();
  if (result.finalized > 0 || result.failed > 0) {
    logger.info('Attendance finalization finished', result);
  }
  return result;
});

/** Safe on several instances because each day is upserted under an employee row lock. */
function scheduleAttendanceClose() {
  if (!env.attendance.jobEnabled) {
    return [];
  }
  runAttendanceClose().then(runAttendanceFinalize);
  const timers = [
    setInterval(runAttendanceClose, HOUR_MS),
    setInterval(runAttendanceFinalize, FINALIZE_INTERVAL_MS),
  ];
  timers.forEach((timer) => timer.unref());
  return timers;
}

module.exports = {
  runAttendanceClose,
  runAttendanceFinalize,
  scheduleAttendanceClose,
};
