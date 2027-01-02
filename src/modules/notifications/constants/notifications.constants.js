const MODULE_NAME = 'notifications';
const ROUTE_PREFIX = '/notifications';

const MAX_LENGTHS = { type: 60, title: 160, body: 500, entityType: 40 };

const NOTIFICATION_TYPES = {
  LEAVE_CREATED: 'leave.created',
  LEAVE_APPROVED: 'leave.approved',
  LEAVE_REJECTED: 'leave.rejected',
  LEAVE_CANCELLED: 'leave.cancelled',
  CORRECTION_CREATED: 'correction_request.created',
  CORRECTION_APPROVED: 'correction_request.approved',
  CORRECTION_REJECTED: 'correction_request.rejected',
  CORRECTION_CANCELLED: 'correction_request.cancelled',
  TASK_ASSIGNED: 'task.assigned',
  TASK_UNASSIGNED: 'task.unassigned',
  TASK_CANCELLED: 'task.cancelled',
  TASK_DUE_DATE_CHANGED: 'task.due_date_changed',
  TASK_COMMENTED: 'task.commented',
  TASK_BLOCKED: 'task.blocked',
  TASK_DONE: 'task.done',
  PROJECT_MANAGER_ASSIGNED: 'project.manager_assigned',
  PROJECT_LEAD_ADDED: 'project.lead_added',
  PROJECT_MEMBER_ADDED: 'project.member_added',
  PROJECT_REMOVED: 'project.removed',
};

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  MAX_LENGTHS,
  NOTIFICATION_TYPES,
};
