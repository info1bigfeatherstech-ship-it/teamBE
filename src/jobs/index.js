const { scheduleSessionCleanup } = require('./maintenance/session-cleanup.job');

/**
 * Background jobs registry.
 * Daily attendance close and reminders will be registered here.
 */
function registerJobs() {
  return [scheduleSessionCleanup()];
}

module.exports = {
  registerJobs,
};
