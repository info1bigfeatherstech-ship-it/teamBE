const notificationsService = require('./notifications.service');
const notificationsModel = require('../models/notifications.model');
const { NOTIFICATION_TYPES: TYPES } = require('../constants/notifications.constants');
const { subscribe } = require('../../../common/events/domain-events');
const audience = require('../../../common/events/audience');

const day = (value) => new Date(value).toISOString().slice(0, 10);
const fullName = (person) => (person ? `${person.firstName} ${person.lastName}`.trim() : 'Someone');
const withNote = (text, note) => (note ? `${text} Note: ${note}` : text);

const REQUESTS = {
  leave: {
    label: 'Leave request',
    noun: 'leave request',
    find: (id) => notificationsModel.findLeave(id),
    describe(row) {
      const from = day(row.fromDate);
      const to = day(row.toDate);
      return `${row.leaveType.name} (${from === to ? from : `${from} to ${to}`})`;
    },
  },
  correction_request: {
    label: 'Attendance correction request',
    noun: 'attendance correction request',
    find: (id) => notificationsModel.findCorrection(id),
    describe: (row) => day(row.shiftDate),
    subject: (row) => `the attendance correction for ${day(row.shiftDate)}`,
  },
};

const capitalize = (text) => text.charAt(0).toUpperCase() + text.slice(1);

async function requestNotifications(event, resource, action) {
  if (!['created', 'approved', 'rejected', 'cancelled'].includes(action) || !event.entityId) return [];
  const kind = REQUESTS[resource];
  const request = await kind.find(event.entityId);
  if (!request) return [];
  const employee = await audience.findEmployee(request.employeeId);
  if (!employee) return [];

  const what = kind.describe(request);
  const subject = kind.subject ? kind.subject(request) : what;
  const name = fullName(employee);
  const byEmployee = Boolean(event.actorUserId) && event.actorUserId === employee.userId;
  const groups = [];

  if (action === 'created') {
    groups.push({
      users: await audience.findRecipients({ userIds: await audience.findApproverIds(employee) }),
      title: `New ${kind.noun} from ${name}`,
      body: `${name} requested ${subject}.`,
    });
  } else if (action === 'cancelled') {
    const reason = request.cancellationReason;
    if (byEmployee || !event.actorUserId) {
      const userIds = await audience.findApproverIds(employee);
      groups.push({
        users: await audience.findRecipients({ userIds: [...userIds, request.decidedByUserId] }),
        title: `${kind.label} cancelled for ${name}`,
        body: withNote(`${capitalize(subject)} for ${name} was cancelled.`, reason),
      });
    }
    if (!byEmployee) {
      groups.push({
        users: await audience.findRecipients({ employeeIds: [employee.id] }),
        title: `${kind.label} cancelled`,
        body: withNote(`Your ${kind.noun} for ${what} was cancelled.`, reason),
      });
    }
  } else {
    groups.push({
      users: await audience.findRecipients({ employeeIds: [employee.id] }),
      title: `${kind.label} ${action}`,
      body: withNote(`Your ${kind.noun} for ${what} was ${action}.`, request.decisionNote),
    });
  }

  const rows = [];
  for (const { users, title, body } of groups) {
    for (const user of users) {
      if (await audience.canSeeEmployee(user, employee.id)) {
        rows.push({ userId: user.id, type: `${resource}.${action}`, title, body, entityType: resource, entityId: request.id });
      }
    }
  }
  return rows;
}

async function actorName(event) {
  return fullName(event.actorUserId ? await notificationsModel.findUserName(event.actorUserId) : null);
}

const TASK_ACTIONS = ['created', 'assignee_added', 'assignee_removed', 'updated', 'cancelled', 'commented', 'progress_updated'];

async function taskNotifications(event, action) {
  if (!TASK_ACTIONS.includes(action)) return [];
  const data = event.data || {};
  if (action === 'updated' && !data.dueDateChanged) return [];
  if (action === 'progress_updated' && !['BLOCKED', 'DONE'].includes(data.status)) return [];

  const task = await audience.findTask(event.entityId);
  if (!task) return [];
  const actor = await actorName(event);
  const title = `"${task.title}"`;
  const assignees = task.assignees.map((row) => row.employeeId);
  const involved = { userIds: [task.createdByUserId], employeeIds: assignees };

  const build = async (targets, type, heading, body, { checkAccess = true } = {}) => {
    const users = await audience.findRecipients(targets);
    return users
      .filter((user) => !checkAccess || audience.canSeeTask(user, task))
      .map((user) => ({ userId: user.id, type, title: heading, body, entityType: 'task', entityId: task.id }));
  };

  switch (action) {
    case 'created':
    case 'assignee_added':
      return build({ employeeIds: data.addedEmployeeIds || assignees }, TYPES.TASK_ASSIGNED,
        'New task assigned', `${actor} assigned you ${title}.`);
    case 'assignee_removed': {
      const rows = await build({ employeeIds: data.removedEmployeeIds || [] }, TYPES.TASK_UNASSIGNED,
        'Removed from task', `${actor} removed you from ${title}.`, { checkAccess: false });
      if (task.status === 'DONE' && data.previousStatus && data.previousStatus !== 'DONE') {
        rows.push(...(await build(involved, TYPES.TASK_DONE, 'Task completed', `${title} is now complete.`)));
      }
      return rows;
    }
    case 'updated':
      return build(involved, TYPES.TASK_DUE_DATE_CHANGED, 'Task due date changed',
        task.dueDate
          ? `${actor} changed the due date of ${title} to ${day(task.dueDate)}.`
          : `${actor} removed the due date of ${title}.`);
    case 'cancelled':
      return build(involved, TYPES.TASK_CANCELLED, 'Task cancelled', `${actor} cancelled ${title}.`);
    case 'commented':
      return build(involved, TYPES.TASK_COMMENTED, `New comment on ${title}`, `${actor}: ${data.comment || ''}`);
    default: {
      const leads = (task.project?.members || [])
        .filter((member) => member.employeeId === event.employeeId)
        .map((member) => member.leadEmployeeId);
      const watchers = { userIds: [task.createdByUserId], employeeIds: [task.project?.managerEmployeeId, ...leads] };
      if (data.status === 'BLOCKED') {
        return build(watchers, TYPES.TASK_BLOCKED, 'Task blocked', `${actor} marked ${title} as blocked.`);
      }
      return build(watchers, TYPES.TASK_DONE, 'Task completed',
        task.status === 'DONE' ? `${actor} completed ${title}.` : `${actor} completed their part of ${title}.`);
    }
  }
}

const PROJECT_ACTIONS = ['created', 'updated', 'lead_added', 'lead_removed', 'members_added', 'member_removed'];

async function projectNotifications(event, action) {
  if (!PROJECT_ACTIONS.includes(action)) return [];
  const data = event.data || {};
  const added = data.addedEmployeeIds || [];
  const removed = data.removedEmployeeIds || [];
  if (!added.length && !removed.length) return [];

  const project = await audience.findProject(event.entityId);
  if (!project) return [];
  const actor = await actorName(event);
  const name = `"${project.name}"`;
  const base = { entityType: 'project', entityId: project.id };

  const [type, title, body] = {
    lead_added: [TYPES.PROJECT_LEAD_ADDED, 'Added as project lead', `${actor} added you as a team lead on ${name}.`],
    members_added: [TYPES.PROJECT_MEMBER_ADDED, 'Added to project', `${actor} added you to ${name}.`],
  }[action] || [TYPES.PROJECT_MANAGER_ASSIGNED, 'Assigned as project manager', `${actor} made you the manager of ${name}.`];

  const addedUsers = (await audience.findRecipients({ employeeIds: added }))
    .filter((user) => audience.canSeeProject(user, project));
  const removedUsers = await audience.findRecipients({ employeeIds: removed });
  return [
    ...addedUsers.map((user) => ({ ...base, userId: user.id, type, title, body })),
    ...removedUsers.map((user) => ({
      ...base, userId: user.id, type: TYPES.PROJECT_REMOVED,
      title: 'Removed from project', body: `${actor} removed you from ${name}.`,
    })),
  ];
}

async function handleEvent(event) {
  const [resource, action] = String(event.type).split('.');
  let rows = [];
  if (Object.hasOwn(REQUESTS, resource)) rows = await requestNotifications(event, resource, action);
  else if (resource === 'task') rows = await taskNotifications(event, action);
  else if (resource === 'project') rows = await projectNotifications(event, action);
  if (rows.length) await notificationsService.create(rows, event.actorUserId || null);
}

let registered = false;
function registerNotificationEvents() {
  if (registered) return;
  registered = true;
  subscribe(handleEvent);
}

module.exports = { registerNotificationEvents, handleEvent };
