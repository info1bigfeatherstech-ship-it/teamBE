const { scheduleSessionCleanup } = require('./maintenance/session-cleanup.job');
const { scheduleAttendanceClose } = require('./attendance/attendance-close.job');
const { scheduleNotificationCleanup } = require('./notifications/notification-cleanup.job');

/**
 * Background jobs registry.
 */
function registerJobs() {
  return [scheduleSessionCleanup(), scheduleNotificationCleanup(), ...scheduleAttendanceClose()];
}

module.exports = {
  registerJobs,
};
