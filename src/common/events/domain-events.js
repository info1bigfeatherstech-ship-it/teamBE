const logger = require('../../config/logger');
const { getTenant, runWithTenantAsync } = require('../tenant/context');

/**
 * In-process events for side effects such as notifications and live updates.
 * Publish only after the database change has committed. A failing handler is
 * logged and never fails the business action.
 *
 * Event shape:
 *   type        'leave.created' | 'leave.approved' | 'leave.rejected' | 'leave.cancelled'
 *               | 'correction_request.created' | '.approved' | '.rejected' | '.cancelled'
 *               | 'attendance.changed' | 'task.*' | 'project.*'
 *   entityId    id of the changed record (may be null for bulk attendance changes)
 *   employeeId  employee the record belongs to, when there is one
 *   actorUserId user who caused it (may be null for system jobs)
 *   data        optional extra fields
 */
const handlers = [];

function subscribe(handler) {
  handlers.push(handler);
}

async function publish(event) {
  const tenant = getTenant();
  const companyId = event.companyId || tenant?.companyId;
  if (!companyId || handlers.length === 0) {
    return;
  }
  const context = tenant?.companyId === companyId ? tenant : { companyId, platformAdmin: false };
  for (const handler of handlers) {
    try {
      await runWithTenantAsync(context, () => handler({ ...event, companyId }));
    } catch (error) {
      logger.error('Domain event handler failed', { type: event.type, entityId: event.entityId, reason: error?.message });
    }
  }
}

module.exports = { subscribe, publish };
