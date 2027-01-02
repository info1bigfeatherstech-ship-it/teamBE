const { getRequiredPrisma } = require('../../config/database');
const { requireCompanyId } = require('../tenant/context');
const { resolveTeamScope, scopeEmployees } = require('../security/team-scope');

/**
 * Finds who may hear about a record. Everything is read when the event happens,
 * so role, manager, and membership changes apply at once.
 */
const COMPANY_WIDE_ROLES = ['ADMIN', 'HR'];
const TASK_ROLES = ['ADMIN', 'HR', 'MANAGER', 'TEAM_LEAD', 'EMPLOYEE'];

const userSelect = {
  id: true,
  firstName: true,
  lastName: true,
  role: { select: { code: true } },
  employee: { select: { id: true, isActive: true } },
};

const projectSelect = {
  id: true,
  name: true,
  managerEmployeeId: true,
  leads: { select: { employeeId: true } },
  members: { select: { employeeId: true, leadEmployeeId: true } },
};

const unique = (ids) => [...new Set((ids || []).filter(Boolean))];

// Required lazily: the tasks service publishes events and must not load in a cycle.
const tasksService = () => require('../../modules/tasks/services/tasks.service');

function toViewer(user) {
  return { ...user, roleCode: user.role.code };
}

function activeUsersWhere(extra = {}) {
  return { companyId: requireCompanyId(), isActive: true, role: { isActive: true }, ...extra };
}

async function findUsers(where) {
  const users = await getRequiredPrisma().user.findMany({ where: activeUsersWhere(where), select: userSelect });
  return users.map(toViewer);
}

/** Active logins by user id and/or employee id. Inactive employees are skipped. */
async function findRecipients({ userIds = [], employeeIds = [] } = {}) {
  const users = unique(userIds);
  const employees = unique(employeeIds);
  const or = [];
  if (users.length) {
    or.push({ id: { in: users }, OR: [{ employee: { is: null } }, { employee: { is: { isActive: true } } }] });
  }
  if (employees.length) {
    or.push({ employee: { is: { id: { in: employees }, isActive: true } } });
  }
  return or.length ? findUsers({ OR: or }) : [];
}

function findCompanyWideUsers() {
  return findUsers({ role: { isActive: true, code: { in: COMPANY_WIDE_ROLES } } });
}

function findEmployee(id) {
  return getRequiredPrisma().employee.findFirst({
    where: { id, companyId: requireCompanyId() },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      userId: true,
      isActive: true,
      reportingManager: {
        select: {
          id: true,
          isActive: true,
          user: { select: { id: true, isActive: true, role: { select: { code: true, isActive: true } } } },
        },
      },
    },
  });
}

function activeManagerUserId(employee) {
  const manager = employee.reportingManager;
  const user = manager?.user;
  const usable =
    manager?.isActive && manager.id !== employee.id && user?.isActive && user.role?.isActive && user.role.code === 'MANAGER';
  return usable ? user.id : null;
}

/** The direct manager when that person can approve, otherwise every active ADMIN and HR user. */
async function findApproverIds(employee) {
  const managerUserId = activeManagerUserId(employee);
  if (managerUserId) {
    return [managerUserId];
  }
  return (await findCompanyWideUsers()).map((user) => user.id).filter((id) => id !== employee.userId);
}

async function canSeeEmployee(viewer, employeeId) {
  if (viewer.employee?.id === employeeId) {
    return true;
  }
  if (!COMPANY_WIDE_ROLES.includes(viewer.roleCode) && viewer.roleCode !== 'MANAGER') {
    return false;
  }
  const scope = await resolveTeamScope(viewer);
  if (!scope.restricted) {
    return true;
  }
  const found = await getRequiredPrisma().employee.findFirst({
    where: scopeEmployees({ id: employeeId, companyId: requireCompanyId() }, scope),
    select: { id: true },
  });
  return Boolean(found);
}

/** Users who may read an employee's HR records: the employee, their manager, ADMIN, and HR. */
async function findEmployeeViewers(employeeId) {
  const employee = await findEmployee(employeeId);
  if (!employee) {
    return [];
  }
  const related = unique([employee.userId, employee.reportingManager?.user?.id]);
  const candidates = await findUsers({
    OR: [{ role: { code: { in: COMPANY_WIDE_ROLES } } }, { id: { in: related } }],
  });
  const allowed = await Promise.all(candidates.map((viewer) => canSeeEmployee(viewer, employeeId)));
  return candidates.filter((_, index) => allowed[index]);
}

function findCompanyViewers() {
  return findUsers({
    OR: [{ role: { code: { in: COMPANY_WIDE_ROLES } } }, { employee: { is: { isActive: true } } }],
  });
}

function findProject(id) {
  return getRequiredPrisma().taskProject.findFirst({
    where: { id, companyId: requireCompanyId() },
    select: projectSelect,
  });
}

function findTask(id) {
  return getRequiredPrisma().task.findFirst({
    where: { id, companyId: requireCompanyId() },
    select: {
      id: true,
      title: true,
      status: true,
      dueDate: true,
      projectId: true,
      createdByUserId: true,
      assignees: { select: { employeeId: true } },
      project: { select: projectSelect },
    },
  });
}

function projectParticipantIds(project) {
  return project ? [...tasksService().projectParticipantIds(project)] : [];
}

function canSeeProject(viewer, project) {
  return TASK_ROLES.includes(viewer.roleCode) && tasksService().canSeeProject(project, viewer, viewer.employee);
}

function canSeeTask(viewer, task) {
  if (!TASK_ROLES.includes(viewer.roleCode)) {
    return false;
  }
  const service = tasksService();
  // Same rule as tasksModel.listVisibleProjectIds, limited to the task's project.
  const projectIds =
    task.project && viewer.employee && service.projectParticipantIds(task.project).has(viewer.employee.id)
      ? [task.project.id]
      : [];
  return service.canSeeTask(task, viewer, viewer.employee, projectIds);
}

function findTaskCandidates(userIds, employeeIds) {
  return findUsers({
    OR: [
      { role: { code: { in: COMPANY_WIDE_ROLES } } },
      { id: { in: unique(userIds) } },
      { employee: { is: { id: { in: unique(employeeIds) } } } },
    ],
  });
}

async function findTaskViewers(task) {
  const candidates = await findTaskCandidates(
    [task.createdByUserId],
    [...task.assignees.map((row) => row.employeeId), ...projectParticipantIds(task.project)]
  );
  return candidates.filter((viewer) => canSeeTask(viewer, task));
}

async function findProjectViewers(project) {
  const candidates = await findTaskCandidates([], projectParticipantIds(project));
  return candidates.filter((viewer) => canSeeProject(viewer, project));
}

module.exports = {
  unique,
  findRecipients,
  findEmployee,
  findApproverIds,
  canSeeEmployee,
  findEmployeeViewers,
  findCompanyViewers,
  findProject,
  findTask,
  projectParticipantIds,
  canSeeTask,
  canSeeProject,
  findTaskViewers,
  findProjectViewers,
};
