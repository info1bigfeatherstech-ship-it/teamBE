const { getRequiredPrisma } = require('../../../config/database');
const logger = require('../../../config/logger');
const { publish } = require('../../../common/events/domain-events');
const { toDateOnly, formatDateOnly } = require('../../shifts/utils/shift-time');

/**
 * Announces a committed change to one employee's attendance day.
 * entityId is the attendance day id, or null when no day row exists.
 */
async function publishAttendanceChanged({ companyId, employeeId, shiftDate, actorUserId, data = {} }) {
  const date = formatDateOnly(shiftDate);
  let entityId = null;
  try {
    const day = await getRequiredPrisma().attendanceDay.findFirst({
      where: { companyId, employeeId, date: toDateOnly(date) },
      select: { id: true },
    });
    entityId = day?.id || null;
  } catch (error) {
    logger.warn('Could not resolve attendance day for event', { employeeId, reason: error.message });
  }
  await publish({
    type: 'attendance.changed',
    companyId,
    entityId,
    employeeId,
    actorUserId: actorUserId || null,
    data: { shiftDate: date, from: date, to: date, ...data },
  });
}

module.exports = { publishAttendanceChanged };
