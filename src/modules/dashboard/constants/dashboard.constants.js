const MODULE_NAME = 'dashboard';
const ROUTE_PREFIX = '/dashboard';

const TEAM_ROLES = ['ADMIN', 'HR', 'MANAGER'];
const OPEN_TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'BLOCKED'];
const NOT_MARKED = 'NOT_MARKED';

const LIMITS = {
  tasks: 5,
  requests: 5,
  onLeave: 20,
  holidays: 5,
  leaveBalances: 50,
};

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  TEAM_ROLES,
  OPEN_TASK_STATUSES,
  NOT_MARKED,
  LIMITS,
};
