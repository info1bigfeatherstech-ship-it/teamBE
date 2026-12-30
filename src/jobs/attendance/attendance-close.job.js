const env = require('../../config/env');
const logger = require('../../config/logger');
const attendanceService = require('../../modules/attendance/services/attendance.service');
const { todayInCompany, addDays } = require('../../modules/shifts/utils/shift-time');
const { runWithRlsBypass, runWithTenantAsync } = require('../../common/tenant/context');
const { getRequiredPrisma } = require('../../config/database');

const HOUR_MS = 60 * 60 * 1000;
const FINALIZE_INTERVAL_MS = 5 * 60 * 1000;
// Covers yesterday's night shift and any day missed while the server was down briefly.
const LOOKBACK_DAYS = 2;

async function listActiveCompanies() {
  return getRequiredPrisma().company.findMany({
    where: { isActive: true },
    select: { id: true, code: true, timezone: true },
    orderBy: { code: 'asc' },
  });
}

async function forEachActiveCompany(task) {
  const companies = await runWithRlsBypass(() => listActiveCompanies());
  const results = [];
  for (const company of companies) {
    const result = await runWithTenantAsync(
      {
        companyId: company.id,
        companyCode: company.code,
        timezone: company.timezone,
        platformAdmin: false,
      },
      () => task(company)
    );
    results.push(result);
  }
  return results;
}

function guarded(name, task) {
  let running = false;
  return async function run() {
    if (running) {
      return null;
    }
    running = true;
    try {
      return await task();
    } catch (error) {
      logger.error(`${name} failed`, { reason: error.message, stack: error.stack });
      return null;
    } finally {
      running = false;
    }
  };
}

const runAttendanceClose = guarded('Attendance close job', () =>
  forEachActiveCompany(async () => {
    const today = todayInCompany();
    return attendanceService.calculate({
      from: addDays(today, -LOOKBACK_DAYS),
      to: today,
      skipClosedMonths: true,
    });
  })
);

const runAttendanceFinalize = guarded('Attendance finalize job', async () => {
  const results = await forEachActiveCompany(() => attendanceService.finalizeEndedShifts());
  const totals = results.reduce(
    (sum, result) => ({
      finalized: sum.finalized + (result?.finalized || 0),
      failed: sum.failed + (result?.failed || 0),
    }),
    { finalized: 0, failed: 0 }
  );
  if (totals.finalized > 0 || totals.failed > 0) {
    logger.info('Attendance finalization finished', totals);
  }
  return totals;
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
