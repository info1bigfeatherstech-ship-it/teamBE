const { scheduleSessionCleanup } = require('./maintenance/session-cleanup.job');
const { scheduleAttendanceClose } = require('./attendance/attendance-close.job');

/**
 * Background jobs registry.
 */
function registerJobs() {
  return [scheduleSessionCleanup(), scheduleAttendanceClose()].filter(Boolean);
}

module.exports = {
  registerJobs,
};
