const realtimeService = require('./realtime.service');
const { SOCKET_EVENTS } = require('../constants/realtime.constants');
const { subscribe } = require('../../../common/events/domain-events');
const audience = require('../../../common/events/audience');

async function resolveAudience(event, resource) {
  const data = event.data || {};
  let previousEmployeeIds = [...(data.previousEmployeeIds || []), ...(data.removedEmployeeIds || [])];

  if (resource === 'task') {
    const task = await audience.findTask(event.entityId);
    if (!task) return null;
    if (data.previousProjectId) {
      previousEmployeeIds = previousEmployeeIds.concat(
        audience.projectParticipantIds(await audience.findProject(data.previousProjectId))
      );
    }
    return { viewers: await audience.findTaskViewers(task), previousEmployeeIds };
  }
  if (resource === 'project') {
    const project = await audience.findProject(event.entityId);
    if (!project) return null;
    return { viewers: await audience.findProjectViewers(project), previousEmployeeIds };
  }
  if (event.employeeId) {
    return { viewers: await audience.findEmployeeViewers(event.employeeId), previousEmployeeIds: [] };
  }
  if (resource === 'attendance') {
    // A company-wide change carries no record id.
    return { viewers: await audience.findCompanyViewers(), previousEmployeeIds: [], hideId: true };
  }
  return null;
}

async function handleEvent(event) {
  if (!realtimeService.isActive()) return;
  const [resource, action] = String(event.type).split('.');
  if (!action || !['task', 'project', 'leave', 'correction_request', 'attendance'].includes(resource)) return;

  const resolved = await resolveAudience(event, resource);
  if (!resolved) return;

  const at = new Date().toISOString();
  const changed = [SOCKET_EVENTS.DATA_CHANGED, { resource, id: resolved.hideId ? null : event.entityId || null, action, at }];
  const dashboard = [SOCKET_EVENTS.DATA_CHANGED, { resource: 'dashboard', id: null, action: 'changed', at }];

  const deliveries = resolved.viewers.map((viewer) => ({
    userId: viewer.id,
    roleCode: viewer.roleCode,
    events: [changed, dashboard],
  }));

  // People who just lost access only get a generic refresh hint.
  if (resolved.previousEmployeeIds.length) {
    const seen = new Set(resolved.viewers.map((viewer) => viewer.id));
    const previous = await audience.findRecipients({ employeeIds: resolved.previousEmployeeIds });
    for (const viewer of previous) {
      if (!seen.has(viewer.id)) deliveries.push({ userId: viewer.id, events: [dashboard] });
    }
  }
  await realtimeService.deliver(event.companyId, deliveries);
}

let registered = false;
function registerRealtimeEvents() {
  if (registered) return;
  registered = true;
  subscribe(handleEvent);
}

module.exports = { registerRealtimeEvents, handleEvent };
