const { getRequiredPrisma } = require('../../config/database');
const logger = require('../../config/logger');
const { runWithRlsBypass } = require('../../common/tenant/context');

const DAY_MS = 24 * 60 * 60 * 1000;
const RETENTION_DAYS = 90;
const BATCH_SIZE = 1000;

/** Deletes in batches so one run never holds a long lock. */
async function purgeOldNotifications(now = new Date()) {
  const cutoff = new Date(now.getTime() - RETENTION_DAYS * DAY_MS);
  let removed = 0;
  for (;;) {
    const found = await runWithRlsBypass(async () => {
      const db = getRequiredPrisma();
      const rows = await db.notification.findMany({
        where: { createdAt: { lt: cutoff } },
        select: { id: true },
        take: BATCH_SIZE,
      });
      if (rows.length === 0) return 0;
      const { count } = await db.notification.deleteMany({ where: { id: { in: rows.map((row) => row.id) } } });
      removed += count;
      return rows.length;
    });
    if (found < BATCH_SIZE) return removed;
  }
}

let running = false;
async function run() {
  if (running) return;
  running = true;
  try {
    const count = await purgeOldNotifications();
    if (count > 0) {
      logger.info(`Notification cleanup removed ${count} old notifications`);
    }
  } catch (error) {
    logger.error('Notification cleanup failed', { reason: error.message, stack: error.stack });
  } finally {
    running = false;
  }
}

/** Runs at startup and daily. Safe on several instances because the delete is idempotent. */
function scheduleNotificationCleanup() {
  run();
  const timer = setInterval(run, DAY_MS);
  timer.unref();
  return timer;
}

module.exports = {
  RETENTION_DAYS,
  purgeOldNotifications,
  scheduleNotificationCleanup,
};
