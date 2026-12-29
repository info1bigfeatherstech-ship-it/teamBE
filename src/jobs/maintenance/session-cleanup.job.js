const { getRequiredPrisma } = require('../../config/database');
const logger = require('../../config/logger');
const { runWithRlsBypass } = require('../../common/tenant/context');

const DAY_MS = 24 * 60 * 60 * 1000;
// Ended sessions are kept this long so recent logins can still be investigated.
const RETENTION_DAYS = 30;

async function purgeEndedSessions(now = new Date()) {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * DAY_MS);
  const { count } = await runWithRlsBypass(() =>
    getRequiredPrisma().userSession.deleteMany({
      where: {
        OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }],
      },
    })
  );
  return count;
}

async function run() {
  try {
    const count = await purgeEndedSessions();
    if (count > 0) {
      logger.info(`Session cleanup removed ${count} ended sessions`);
    }
  } catch (error) {
    logger.error('Session cleanup failed', { reason: error.message, stack: error.stack });
  }
}

/** Runs at startup and daily. Safe on several instances because the delete is idempotent. */
function scheduleSessionCleanup() {
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return timer;
}

module.exports = {
  purgeEndedSessions,
  scheduleSessionCleanup,
};
