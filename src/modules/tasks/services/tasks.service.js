const tasksModel = require('../models/tasks.model');
const tasksConstants = require('../constants/tasks.constants');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const { NotFoundError, ConflictError, ForbiddenError, ValidationError } = require('../../../common/errors/AppError');
const { todayInCompany, toDateOnly, formatDateOnly } = require('../../shifts/utils/shift-time');
const { SYSTEM_ROLE_CODES } = require('../../roles/constants/roles.constants');
const {
  isCompanyWide,
  canAssignOthers,
  canAssignDepartment,
  canManageProjects,
  canAssignWithoutProject,
} = require('../utils/task-access');
const { statusFromProgress, deriveTaskStatus } = require('../utils/task-progress');
const logger = require('../../../config/logger');
const { publish } = require('../../../common/events/domain-events');

/** Publishes after the write committed and hands the result back to the caller. */
async function announce(result, type, entityId, actor, data = {}, employeeId = null) {
  if (result) {
    await publish({ type, entityId, employeeId, actorUserId: actor.id, data });
  }
  return result;
}

function fieldError(field, message) {
  return new ValidationError('Validation failed', { formErrors: [], fieldErrors: { [field]: [message] } });
}

function loginRole(employee) {
  return employee?.user?.role?.code || null;
}

function isActiveLogin(employee) {
  return Boolean(employee?.user?.isActive);
}

/** Rejects a write when the task changed after the permission checks ran. */
function unchangedTaskGuard(task, { assignees = false } = {}) {
  const key = (row) => row.assignees.map((item) => item.employeeId).sort().join(',');
  const before = key(task);
  return (current) => {
    if (current.status === 'CANCELLED') {
      throw new ConflictError('A cancelled task cannot be updated');
    }
    if (current.projectId !== task.projectId || (assignees && key(current) !== before)) {
      throw new ConflictError('This task was changed by someone else. Reload it and try again');
    }
  };
}

class TasksService {
  async getStatus() {
    return tasksModel.getStatus(tasksConstants.MODULE_NAME);
  }

  async actorEmployee(user) {
    return tasksModel.findEmployee({ userId: user.id });
  }

  async requireLinkedEmployee(user) {
    const employee = await this.actorEmployee(user);
    if (!employee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    return employee;
  }

  projectParticipantIds(project) {
    const ids = new Set();
    if (project.managerEmployeeId) {
      ids.add(project.managerEmployeeId);
    }
    for (const lead of project.leads || []) {
      ids.add(lead.employeeId);
    }
    for (const member of project.members || []) {
      ids.add(member.employeeId);
    }
    return ids;
  }

  isProjectManager(project, actorEmployee) {
    return Boolean(actorEmployee && project.managerEmployeeId === actorEmployee.id);
  }

  isProjectLead(project, actorEmployee) {
    return Boolean(actorEmployee && (project.leads || []).some((row) => row.employeeId === actorEmployee.id));
  }

  isProjectMember(project, actorEmployee) {
    return Boolean(actorEmployee && (project.members || []).some((row) => row.employeeId === actorEmployee.id));
  }

  canSeeProject(project, actor, actorEmployee) {
    if (isCompanyWide(actor)) {
      return true;
    }
    return (
      this.isProjectManager(project, actorEmployee) ||
      this.isProjectLead(project, actorEmployee) ||
      this.isProjectMember(project, actorEmployee)
    );
  }

  canManageProject(project, actor, actorEmployee) {
    if (isCompanyWide(actor)) {
      return true;
    }
    return actor.roleCode === SYSTEM_ROLE_CODES.MANAGER && this.isProjectManager(project, actorEmployee);
  }

  async loadVisibleProject(id, actor) {
    const project = await tasksModel.findProjectById(id);
    if (!project) {
      throw new NotFoundError('Project not found');
    }
    const actorEmployee = await this.actorEmployee(actor);
    if (!this.canSeeProject(project, actor, actorEmployee)) {
      throw new NotFoundError('Project not found');
    }
    return { project, actorEmployee };
  }

  assertManagedProject(project, actor, actorEmployee) {
    if (!project || !this.canSeeProject(project, actor, actorEmployee)) {
      throw new NotFoundError('Project not found');
    }
    if (!this.canManageProject(project, actor, actorEmployee)) {
      throw new ForbiddenError('You cannot manage this project team');
    }
    if (!project.isActive) {
      throw new ConflictError('Cannot change an inactive project');
    }
  }

  /** Runs a team change with the project locked, so checks and writes see the same team. */
  async changeProjectTeam(id, actor, work, fallbackMessage) {
    const { project, actorEmployee } = await this.loadVisibleProject(id, actor);
    this.assertManagedProject(project, actor, actorEmployee);
    return tasksModel.withLockedProject(
      id,
      async (model, locked) => {
        this.assertManagedProject(locked, actor, actorEmployee);
        return work(model, locked);
      },
      fallbackMessage
    );
  }

  visibilityWhere(actor, actorEmployee, projectIds) {
    if (isCompanyWide(actor)) {
      return {};
    }
    const or = [{ createdByUserId: actor.id }];
    if (actorEmployee) {
      or.push({ assignees: { some: { employeeId: actorEmployee.id } } });
    }
    if (projectIds?.length) {
      or.push({ projectId: { in: projectIds } });
    }
    return { OR: or };
  }

  canSeeTask(task, actor, actorEmployee, projectIds) {
    if (isCompanyWide(actor)) {
      return true;
    }
    if (task.createdByUserId === actor.id) {
      return true;
    }
    if (actorEmployee && task.assignees.some((row) => row.employeeId === actorEmployee.id)) {
      return true;
    }
    return Boolean(task.projectId && projectIds?.includes(task.projectId));
  }

  async visibleProjectIds(actor, actorEmployee) {
    if (isCompanyWide(actor) || !actorEmployee) {
      return isCompanyWide(actor) ? null : [];
    }
    return tasksModel.listVisibleProjectIds(actorEmployee.id);
  }

  async loadVisibleTask(id, actor, { detail = false } = {}) {
    const task = await tasksModel.findTaskById(id, { detail });
    if (!task) {
      throw new NotFoundError('Task not found');
    }
    const actorEmployee = await this.actorEmployee(actor);
    const projectIds = await this.visibleProjectIds(actor, actorEmployee);
    if (!this.canSeeTask(task, actor, actorEmployee, projectIds)) {
      throw new NotFoundError('Task not found');
    }
    return { task, actorEmployee, projectIds };
  }

  canEditTask(task, actor, actorEmployee) {
    if (task.status === 'CANCELLED') {
      return false;
    }
    if (isCompanyWide(actor) || task.createdByUserId === actor.id) {
      return true;
    }
    return Boolean(
      actor.roleCode === SYSTEM_ROLE_CODES.MANAGER &&
        actorEmployee &&
        task.project?.managerEmployeeId === actorEmployee.id
    );
  }

  assertReportsToProjectManager(employee, project) {
    if (!project.managerEmployeeId) {
      throw new ConflictError('This project has no manager');
    }
    if (employee.reportingManagerId !== project.managerEmployeeId) {
      throw new ConflictError('Project team leads and members must report to the project manager');
    }
  }

  assertActiveEmployee(employee, label) {
    if (!employee) {
      throw new NotFoundError(`${label} not found`);
    }
    if (!employee.isActive) {
      throw new ConflictError(`${label} is inactive`);
    }
  }

  async requireProjectManagerEmployee(employeeId, model = tasksModel) {
    const employee = await model.findEmployee({ id: employeeId });
    this.assertActiveEmployee(employee, 'Project manager');
    if (!isActiveLogin(employee) || loginRole(employee) !== SYSTEM_ROLE_CODES.MANAGER) {
      throw new ConflictError('Project manager must be an active employee with the MANAGER login role');
    }
    return employee;
  }

  assignableIdsForActor(project, actor, actorEmployee) {
    if (isCompanyWide(actor) || this.isProjectManager(project, actorEmployee)) {
      return this.projectParticipantIds(project);
    }
    if (this.isProjectLead(project, actorEmployee)) {
      const ids = new Set([actorEmployee.id]);
      for (const member of project.members || []) {
        if (member.leadEmployeeId === actorEmployee.id && member.employee?.isActive !== false) {
          ids.add(member.employeeId);
        }
      }
      return ids;
    }
    return new Set(actorEmployee ? [actorEmployee.id] : []);
  }

  async resolveAssignees(payload, actor, actorEmployee) {
    const scope = payload.assignScope || (payload.assigneeIds?.length ? 'USERS' : 'PERSONAL');

    if (scope === 'PERSONAL') {
      if (!actorEmployee) {
        throw new ForbiddenError('A linked employee is required to create a personal task');
      }
      return { scope, employeeIds: [actorEmployee.id], project: payload.projectId ? await this.assertUsableProject(payload.projectId, actor) : null };
    }

    if (!canAssignOthers(actor)) {
      throw new ForbiddenError('You can only create a personal task');
    }

    if (scope === 'DEPARTMENT') {
      if (!canAssignDepartment(actor)) {
        throw new ForbiddenError('Only ADMIN or HR can assign a department');
      }
      const department = await tasksModel.findDepartment(payload.departmentId);
      if (!department) {
        throw new NotFoundError('Department not found');
      }
      if (!department.isActive) {
        throw new ConflictError('Cannot assign a task to an inactive department');
      }
      const employees = await tasksModel.findDepartmentEmployees(department.id);
      if (employees.length === 0) {
        throw new ConflictError('This department has no active employees');
      }
      if (employees.length > tasksConstants.MAX_ASSIGNEES) {
        throw new ConflictError(`A task cannot have more than ${tasksConstants.MAX_ASSIGNEES} assignees`);
      }
      return {
        scope,
        employeeIds: employees.map((row) => row.id),
        project: payload.projectId ? await this.assertUsableProject(payload.projectId, actor) : null,
      };
    }

    if (!actorEmployee && !isCompanyWide(actor)) {
      throw new NotFoundError('No employee record is linked to this login');
    }

    let project = null;
    if (!payload.projectId && !isCompanyWide(actor)) {
      if (!canAssignWithoutProject(actor)) {
        throw fieldError('projectId', 'projectId is required to assign other people');
      }
      return this.resolveDirectReports(scope, payload, actorEmployee);
    }
    if (scope === 'TEAM' && !payload.projectId) {
      throw fieldError('projectId', 'projectId is required when assignScope is TEAM');
    }
    if (payload.projectId) {
      project = await this.assertUsableProject(payload.projectId, actor);
    }

    let employeeIds = [];
    if (scope === 'TEAM') {
      if (!this.canAssignOnProject(project, actor, actorEmployee)) {
        throw new ForbiddenError('You can only assign a team on a project you manage or lead');
      }
      if (isCompanyWide(actor) || this.isProjectManager(project, actorEmployee)) {
        employeeIds = [...(project.leads || []), ...(project.members || [])]
          .filter((row) => row.employee?.isActive)
          .map((row) => row.employeeId);
      } else {
        employeeIds = (project.members || [])
          .filter((row) => row.leadEmployeeId === actorEmployee.id && row.employee?.isActive)
          .map((row) => row.employeeId);
      }
      if (employeeIds.length === 0) {
        throw new ConflictError('This project team has no active employees to assign');
      }
    } else {
      employeeIds = [...new Set(payload.assigneeIds || [])];
    }

    if (employeeIds.length === 0) {
      throw fieldError('assigneeIds', 'At least one assignee is required');
    }
    if (employeeIds.length > tasksConstants.MAX_ASSIGNEES) {
      throw new ConflictError(`A task cannot have more than ${tasksConstants.MAX_ASSIGNEES} assignees`);
    }

    const employees = await tasksModel.findEmployeesByIds(employeeIds);
    if (employees.length !== employeeIds.length) {
      throw new NotFoundError('Employee not found');
    }
    if (scope === 'TEAM') {
      employeeIds = employees.filter((row) => row.isActive).map((row) => row.id);
      if (employeeIds.length === 0) {
        throw new ConflictError('This project team has no active employees to assign');
      }
    } else if (employees.some((row) => !row.isActive)) {
      throw new ConflictError('Cannot assign a task to an inactive employee');
    }

    if (project) {
      const allowed = this.assignableIdsForActor(project, actor, actorEmployee);
      if (employeeIds.some((id) => !allowed.has(id))) {
        throw new ForbiddenError('You can only assign people on this project team');
      }
    } else if (!isCompanyWide(actor)) {
      throw new ForbiddenError('You can only assign employees on a project team');
    }

    return { scope, employeeIds, project };
  }

  assertActiveManager(actorEmployee) {
    if (!actorEmployee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    if (!actorEmployee.isActive) {
      throw new ForbiddenError('An inactive manager cannot assign tasks');
    }
  }

  /** Without a project a manager may assign direct reports, and may include themselves. */
  isDirectReportOrSelf(employee, actorEmployee) {
    return employee.id === actorEmployee.id || employee.reportingManagerId === actorEmployee.id;
  }

  async resolveDirectReports(scope, payload, actorEmployee) {
    this.assertActiveManager(actorEmployee);

    let employeeIds;
    if (scope === 'TEAM') {
      const reports = await tasksModel.findDirectReports(actorEmployee.id);
      if (reports.length === 0) {
        throw new ConflictError('You have no active direct reports to assign');
      }
      employeeIds = reports.map((row) => row.id);
    } else {
      employeeIds = [...new Set(payload.assigneeIds || [])];
    }

    if (employeeIds.length === 0) {
      throw fieldError('assigneeIds', 'At least one assignee is required');
    }
    if (employeeIds.length > tasksConstants.MAX_ASSIGNEES) {
      throw new ConflictError(`A task cannot have more than ${tasksConstants.MAX_ASSIGNEES} assignees`);
    }

    if (scope !== 'TEAM') {
      const employees = await tasksModel.findEmployeesByIds(employeeIds);
      if (employees.length !== employeeIds.length) {
        throw new NotFoundError('Employee not found');
      }
      if (employees.some((row) => !this.isDirectReportOrSelf(row, actorEmployee))) {
        throw new ForbiddenError('Without a project you can only assign employees who report to you');
      }
      if (employees.some((row) => !row.isActive)) {
        throw new ConflictError('Cannot assign a task to an inactive employee');
      }
    }

    return { scope, employeeIds, project: null };
  }

  canAssignOnProject(project, actor, actorEmployee) {
    if (!project) {
      return isCompanyWide(actor);
    }
    if (isCompanyWide(actor) || this.isProjectManager(project, actorEmployee)) {
      return true;
    }
    return this.isProjectLead(project, actorEmployee);
  }

  async assertUsableProject(projectId, actor) {
    const { project } = await this.loadVisibleProject(projectId, actor);
    if (!project.isActive) {
      throw new ConflictError('Cannot use an inactive project');
    }
    return project;
  }

  async assertProject(projectId) {
    if (!projectId) {
      return null;
    }
    const project = await tasksModel.findProjectById(projectId);
    if (!project) {
      throw new NotFoundError('Project not found');
    }
    if (!project.isActive) {
      throw new ConflictError('Cannot use an inactive project');
    }
    return project;
  }

  async createProject(payload, actor) {
    if (!canManageProjects(actor)) {
      throw new ForbiddenError('You cannot create a project');
    }

    let managerEmployeeId = payload.managerEmployeeId || null;
    if (actor.roleCode === SYSTEM_ROLE_CODES.MANAGER) {
      const actorEmployee = await this.requireLinkedEmployee(actor);
      if (managerEmployeeId && managerEmployeeId !== actorEmployee.id) {
        throw new ForbiddenError('A manager can create a project only for themselves');
      }
      managerEmployeeId = actorEmployee.id;
    } else if (!managerEmployeeId) {
      throw fieldError('managerEmployeeId', 'managerEmployeeId is required');
    }

    await this.requireProjectManagerEmployee(managerEmployeeId);

    const project = await tasksModel.createProject({
      name: payload.name,
      description: payload.description || null,
      managerEmployeeId,
      createdByUserId: actor.id,
    });
    logger.info('Task project created', { projectId: project.id, actorId: actor.id, managerEmployeeId });
    return announce(project, 'project.created', project.id, actor, { addedEmployeeIds: [managerEmployeeId] });
  }

  async listProjects(query = {}, actor) {
    const actorEmployee = await this.actorEmployee(actor);
    const pagination = getPagination(query);
    const where = {};
    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }
    if (query.search) {
      where.name = { contains: query.search, mode: 'insensitive' };
    }
    if (!isCompanyWide(actor)) {
      const projectIds = actorEmployee ? await tasksModel.listVisibleProjectIds(actorEmployee.id) : [];
      where.id = { in: projectIds };
    }
    const { items, total } = await tasksModel.findProjects({
      where,
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'name']: query.sortOrder || 'asc' }, { id: 'asc' }],
    });
    return { items, meta: getPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total }) };
  }

  async getProjectById(id, actor) {
    const { project } = await this.loadVisibleProject(id, actor);
    return project;
  }

  async updateProject(id, payload, actor) {
    if (!canManageProjects(actor)) {
      throw new ForbiddenError('You cannot update a project');
    }
    const { project } = await this.loadVisibleProject(id, actor);
    const actorEmployee = await this.actorEmployee(actor);
    if (!this.canManageProject(project, actor, actorEmployee)) {
      throw new NotFoundError('Project not found');
    }
    if (payload.isActive === false && project.isActive) {
      throw new ConflictError('Use DELETE to deactivate a project');
    }

    const changes = {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.description !== undefined ? { description: payload.description } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    };

    if (payload.managerEmployeeId !== undefined && !isCompanyWide(actor)) {
      throw new ForbiddenError('Only ADMIN or HR can change the project manager');
    }

    let previousManagerId = null;
    const updated = await tasksModel.withLockedProject(
      id,
      async (model, locked) => {
        previousManagerId = locked?.managerEmployeeId || null;
        if (!locked || !this.canManageProject(locked, actor, actorEmployee)) {
          throw new NotFoundError('Project not found');
        }
        if (payload.managerEmployeeId !== undefined) {
          await this.requireProjectManagerEmployee(payload.managerEmployeeId, model);
          const team = [...(locked.leads || []), ...(locked.members || [])];
          if (team.some((row) => row.employee?.reportingManagerId !== payload.managerEmployeeId)) {
            throw new ConflictError('Every project team lead and member must report to the new project manager');
          }
          changes.managerEmployeeId = payload.managerEmployeeId;
        }
        return model.updateProject(id, changes);
      },
      'Failed to update project'
    );
    const moved = changes.managerEmployeeId && changes.managerEmployeeId !== previousManagerId;
    return announce(updated, 'project.updated', id, actor, moved
      ? { addedEmployeeIds: [changes.managerEmployeeId], removedEmployeeIds: previousManagerId ? [previousManagerId] : [] }
      : {});
  }

  async deactivateProject(id, actor) {
    if (!canManageProjects(actor)) {
      throw new ForbiddenError('You cannot deactivate a project');
    }
    const { project } = await this.loadVisibleProject(id, actor);
    const actorEmployee = await this.actorEmployee(actor);
    if (!this.canManageProject(project, actor, actorEmployee)) {
      throw new NotFoundError('Project not found');
    }
    if (!project.isActive) {
      throw new ConflictError('Project is already inactive');
    }
    return announce(await tasksModel.updateProject(id, { isActive: false }), 'project.deactivated', id, actor);
  }

  async addProjectLead(projectId, employeeId, actor) {
    const updated = await this.changeProjectTeam(projectId, actor, async (model, project) => {
      if (!project.managerEmployeeId) {
        throw new ConflictError('Set a project manager before adding team leads');
      }
      const employee = await model.findEmployee({ id: employeeId });
      this.assertActiveEmployee(employee, 'Team lead');
      if (employee.id === project.managerEmployeeId) {
        throw new ConflictError('The project manager cannot also be a team lead on the same project');
      }
      if (!isActiveLogin(employee) || loginRole(employee) !== SYSTEM_ROLE_CODES.TEAM_LEAD) {
        throw new ConflictError('A project team lead must have the TEAM_LEAD login role');
      }
      this.assertReportsToProjectManager(employee, project);
      if (this.isProjectLead(project, employee) || this.isProjectMember(project, employee)) {
        throw new ConflictError('This employee is already on the project team');
      }
      return model.addProjectLead({ projectId, employeeId });
    }, 'Failed to add project team lead');
    logger.info('Project team lead added', { projectId, employeeId, actorId: actor.id });
    return announce(updated, 'project.lead_added', projectId, actor, { addedEmployeeIds: [employeeId] }, employeeId);
  }

  async removeProjectLead(projectId, employeeId, actor) {
    const { project, movedMembers } = await this.changeProjectTeam(projectId, actor, async (model, locked) => {
      if (!this.isProjectLead(locked, { id: employeeId })) {
        throw new NotFoundError('Project team lead not found');
      }
      return model.removeProjectLead({ projectId, employeeId });
    }, 'Failed to remove project team lead');
    logger.info('Project team lead removed', { projectId, employeeId, movedMembers, actorId: actor.id });
    return announce(project, 'project.lead_removed', projectId, actor, { removedEmployeeIds: [employeeId] }, employeeId);
  }

  assertProjectMemberCandidate(employee, project) {
    this.assertActiveEmployee(employee, 'Employee');
    if (employee.id === project.managerEmployeeId) {
      throw new ConflictError('The project manager cannot also be a member on the same project');
    }
    this.assertReportsToProjectManager(employee, project);
    if (this.isProjectLead(project, employee) || this.isProjectMember(project, employee)) {
      throw new ConflictError('This employee is already on the project team');
    }
  }

  assertUsableLead(project, leadEmployeeId) {
    const lead = (project.leads || []).find((row) => row.employeeId === leadEmployeeId);
    if (!lead) {
      throw new NotFoundError('Project team lead not found');
    }
    if (!lead.employee?.isActive) {
      throw new ConflictError('Cannot place a member under an inactive team lead');
    }
  }

  async addProjectMember(projectId, payload, actor) {
    const employeeIds = payload.employeeIds || [payload.employeeId];
    const leadEmployeeId = payload.leadEmployeeId || null;
    const updated = await this.changeProjectTeam(projectId, actor, async (model, project) => {
      if (leadEmployeeId) {
        this.assertUsableLead(project, leadEmployeeId);
      } else if (!project.managerEmployeeId) {
        throw new ConflictError('Set a project manager before adding members');
      }

      const employees = await model.findEmployeesByIds(employeeIds);
      if (employees.length !== employeeIds.length) {
        throw new NotFoundError(employeeIds.length === 1 ? 'Employee not found' : 'One or more employees were not found');
      }
      for (const employee of employees) {
        this.assertProjectMemberCandidate(employee, project);
      }
      return model.addProjectMembers({ projectId, employeeIds, leadEmployeeId });
    }, 'Failed to add project member');
    logger.info('Project members added', { projectId, employeeIds, leadEmployeeId, actorId: actor.id });
    return announce(updated, 'project.members_added', projectId, actor, { addedEmployeeIds: employeeIds });
  }

  async updateProjectMember(projectId, employeeId, payload, actor) {
    const leadEmployeeId = payload.leadEmployeeId || null;
    let previousLeadId = null;
    const updated = await this.changeProjectTeam(projectId, actor, async (model, project) => {
      const member = (project.members || []).find((row) => row.employeeId === employeeId);
      if (!member) {
        throw new NotFoundError('Project member not found');
      }
      previousLeadId = member.leadEmployeeId || null;
      if (leadEmployeeId === employeeId) {
        throw new ConflictError('A member cannot lead themselves on the project');
      }
      if (leadEmployeeId && leadEmployeeId !== member.leadEmployeeId) {
        this.assertUsableLead(project, leadEmployeeId);
      }
      const result = await model.updateProjectMember({ projectId, employeeId, leadEmployeeId });
      if (!result) {
        throw new NotFoundError('Project member not found');
      }
      return result;
    }, 'Failed to update project member');
    logger.info('Project member moved', { projectId, employeeId, leadEmployeeId, actorId: actor.id });
    return announce(updated, 'project.member_moved', projectId, actor, {
      previousEmployeeIds: previousLeadId ? [previousLeadId] : [],
    }, employeeId);
  }

  async removeProjectMember(projectId, employeeId, actor) {
    const updated = await this.changeProjectTeam(projectId, actor, async (model, project) => {
      if (!this.isProjectMember(project, { id: employeeId })) {
        throw new NotFoundError('Project member not found');
      }
      const result = await model.removeProjectMember({ projectId, employeeId });
      if (!result) {
        throw new NotFoundError('Project member not found');
      }
      return result;
    }, 'Failed to remove project member');
    return announce(updated, 'project.member_removed', projectId, actor, { removedEmployeeIds: [employeeId] }, employeeId);
  }

  async createTask(payload, actor) {
    const actorEmployee = await this.actorEmployee(actor);
    if (!isCompanyWide(actor) && !actorEmployee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    const assigned = await this.resolveAssignees(payload, actor, actorEmployee);
    const task = await tasksModel.createTask({
      actorUserId: actor.id,
      assigneeIds: assigned.employeeIds,
      task: {
        title: payload.title,
        description: payload.description || null,
        projectId: payload.projectId || assigned.project?.id || null,
        priority: payload.priority || 'MEDIUM',
        assignScope: assigned.scope,
        startDate: payload.startDate || null,
        dueDate: payload.dueDate || null,
        createdByUserId: actor.id,
        createdByEmployeeId: actorEmployee?.id || null,
      },
    });
    logger.info('Task created', { taskId: task.id, actorId: actor.id, assigneeCount: assigned.employeeIds.length });
    return announce(task, 'task.created', task.id, actor, { addedEmployeeIds: assigned.employeeIds });
  }

  async listTasks(query, actor, extraWhere = {}) {
    const actorEmployee = await this.actorEmployee(actor);
    const projectIds = await this.visibleProjectIds(actor, actorEmployee);
    const pagination = getPagination(query);
    const where = { AND: [this.visibilityWhere(actor, actorEmployee, projectIds), extraWhere] };

    if (query.status) where.AND.push({ status: query.status });
    if (query.priority) where.AND.push({ priority: query.priority });
    if (query.projectId) where.AND.push({ projectId: query.projectId });
    if (query.assigneeId) where.AND.push({ assignees: { some: { employeeId: query.assigneeId } } });
    if (query.departmentId) {
      where.AND.push({ assignees: { some: { employee: { departmentId: query.departmentId } } } });
    }
    if (query.search) where.AND.push({ title: { contains: query.search, mode: 'insensitive' } });
    if (query.dueFrom || query.dueTo) {
      where.AND.push({
        dueDate: {
          ...(query.dueFrom ? { gte: toDateOnly(query.dueFrom) } : {}),
          ...(query.dueTo ? { lte: toDateOnly(query.dueTo) } : {}),
        },
      });
    }
    if (query.overdue) {
      where.AND.push({
        dueDate: { lt: toDateOnly(todayInCompany()) },
        status: { notIn: ['DONE', 'CANCELLED'] },
      });
    }

    const { items, total } = await tasksModel.findTasks({
      where,
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'createdAt']: query.sortOrder || 'desc' }, { id: 'asc' }],
    });
    return { items, meta: getPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total }) };
  }

  async listOwn(query, actor) {
    const employee = await this.requireLinkedEmployee(actor);
    return this.listTasks(query, actor, {
      OR: [{ createdByUserId: actor.id }, { assignees: { some: { employeeId: employee.id } } }],
    });
  }

  async listTeam(query, actor) {
    if (!canAssignOthers(actor)) {
      throw new ForbiddenError('You cannot view team tasks');
    }
    if (isCompanyWide(actor)) {
      return this.listTasks(query, actor);
    }
    const employee = await this.requireLinkedEmployee(actor);
    const projectIds =
      actor.roleCode === SYSTEM_ROLE_CODES.MANAGER
        ? await tasksModel.listManagedProjectIds(employee.id)
        : await tasksModel.listLedProjectIds(employee.id);
    return this.listTasks(query, actor, {
      OR: [
        { createdByUserId: actor.id },
        { assignees: { some: { employeeId: employee.id } } },
        ...(projectIds.length ? [{ projectId: { in: projectIds } }] : []),
      ],
    });
  }

  async listAssignees(actor, query = {}) {
    const actorEmployee = await this.actorEmployee(actor);
    if (query.projectId) {
      const project = await this.assertUsableProject(query.projectId, actor);
      const ids = [...this.assignableIdsForActor(project, actor, actorEmployee)];
      if (ids.length === 0) {
        return [];
      }
      const employees = await tasksModel.findEmployeesByIds(ids);
      return employees.filter((row) => row.isActive);
    }
    if (isCompanyWide(actor)) {
      return tasksModel.findActiveEmployees();
    }
    if (!actorEmployee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    // Without a project this lists exactly who can be assigned on a non-project task.
    if (!canAssignWithoutProject(actor) || !actorEmployee.isActive) {
      return [actorEmployee];
    }
    const reports = await tasksModel.findDirectReports(actorEmployee.id);
    return [actorEmployee, ...reports.filter((row) => row.id !== actorEmployee.id)];
  }

  async getTaskById(id, actor) {
    const { task } = await this.loadVisibleTask(id, actor, { detail: true });
    return task;
  }

  async assertProjectChange(task, nextProjectId, actor, actorEmployee) {
    const personal =
      task.assignScope === 'PERSONAL' && task.assignees.every((row) => row.employeeId === actorEmployee?.id);
    const shared = !isCompanyWide(actor) && !personal;

    if (nextProjectId) {
      const project = await this.assertUsableProject(nextProjectId, actor);
      const participants = this.projectParticipantIds(project);
      if (task.assignees.some((row) => !participants.has(row.employeeId))) {
        throw new ConflictError('Every current assignee must belong to the new project team');
      }
      if (shared && nextProjectId !== task.projectId) {
        const allowed = this.assignableIdsForActor(project, actor, actorEmployee);
        if (
          !this.canAssignOnProject(project, actor, actorEmployee) ||
          task.assignees.some((row) => !allowed.has(row.employeeId))
        ) {
          throw new ForbiddenError('You can only move this task to a project where you can assign these people');
        }
      }
      return;
    }

    if (!task.projectId || !shared || task.assignScope === 'DEPARTMENT') {
      return;
    }
    if (!canAssignWithoutProject(actor)) {
      throw new ConflictError('A project task cannot be moved off its project');
    }
    if (task.createdByUserId !== actor.id) {
      throw new ForbiddenError('Only the manager who created this task can move it off its project');
    }
    this.assertActiveManager(actorEmployee);
    if (task.assignees.some((row) => !row.employee || !this.isDirectReportOrSelf(row.employee, actorEmployee))) {
      throw new ConflictError('Every current assignee must report to you before this task can leave its project');
    }
  }

  async updateTask(id, payload, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    if (!this.canEditTask(task, actor, actorEmployee)) {
      throw new ForbiddenError('You cannot update this task');
    }
    if (payload.projectId !== undefined) {
      await this.assertProjectChange(task, payload.projectId || null, actor, actorEmployee);
    }
    const nextStart = payload.startDate !== undefined ? payload.startDate : formatDateOnly(task.startDate);
    const nextDue = payload.dueDate !== undefined ? payload.dueDate : formatDateOnly(task.dueDate);
    if (nextStart && nextDue && nextDue < nextStart) {
      throw fieldError('dueDate', 'dueDate cannot be before startDate');
    }
    const updated = await tasksModel.updateTask(
      id,
      {
        ...(payload.title !== undefined ? { title: payload.title } : {}),
        ...(payload.description !== undefined ? { description: payload.description } : {}),
        ...(payload.projectId !== undefined ? { projectId: payload.projectId } : {}),
        ...(payload.priority !== undefined ? { priority: payload.priority } : {}),
        ...(payload.startDate !== undefined ? { startDate: payload.startDate } : {}),
        ...(payload.dueDate !== undefined ? { dueDate: payload.dueDate } : {}),
      },
      actor.id,
      { action: 'UPDATED', detail: Object.keys(payload).join(',') },
      unchangedTaskGuard(task, { assignees: payload.projectId !== undefined })
    );
    if (!updated) {
      throw new NotFoundError('Task not found');
    }
    const moved = payload.projectId !== undefined && (payload.projectId || null) !== (task.projectId || null);
    return announce(updated, 'task.updated', id, actor, {
      dueDateChanged: (nextDue || null) !== (formatDateOnly(task.dueDate) || null),
      ...(moved && task.projectId ? { previousProjectId: task.projectId } : {}),
    });
  }

  async cancelTask(id, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    if (task.status === 'CANCELLED') {
      throw new ConflictError('Task is already cancelled');
    }
    const ownPersonal = task.assignScope === 'PERSONAL' && task.createdByUserId === actor.id;
    if (!this.canEditTask(task, actor, actorEmployee) && !ownPersonal) {
      throw new ForbiddenError('You cannot cancel this task');
    }
    const cancelled = await tasksModel.updateTask(
      id,
      { status: 'CANCELLED', cancelledAt: new Date(), cancelledByUserId: actor.id },
      actor.id,
      { action: 'CANCELLED', detail: task.title },
      (current) => {
        if (current.status === 'CANCELLED') {
          throw new ConflictError('Task is already cancelled');
        }
      }
    );
    return announce(cancelled, 'task.cancelled', id, actor);
  }

  async updateProgress(id, payload, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    if (!actorEmployee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    if (task.status === 'CANCELLED') {
      throw new ConflictError('A cancelled task cannot be updated');
    }
    const mine = task.assignees.find((row) => row.employeeId === actorEmployee.id);
    if (!mine) {
      throw new ForbiddenError('Only an assignee can update progress');
    }
    const requestedPercent = payload.progressPercent ?? mine.progressPercent;
    const requestedStatus =
      payload.status ||
      (requestedPercent > 0 && mine.status === 'TODO' ? 'IN_PROGRESS' : mine.status);
    const next = statusFromProgress(requestedStatus, requestedPercent);
    const nextAssignees = task.assignees.map((row) =>
      row.employeeId === actorEmployee.id ? { ...row, ...next } : row
    );
    return announce(await tasksModel.updateAssigneeProgress({
      taskId: id,
      employeeId: actorEmployee.id,
      status: next.status,
      progressPercent: next.progressPercent,
      actorUserId: actor.id,
      taskStatus: deriveTaskStatus(nextAssignees),
    }), 'task.progress_updated', id, actor, {
      status: next.status !== mine.status ? next.status : null,
    }, actorEmployee.id);
  }

  async addAssignee(id, employeeId, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    if (!this.canEditTask(task, actor, actorEmployee)) {
      throw new ForbiddenError('You cannot change assignees on this task');
    }
    if (task.status === 'CANCELLED') {
      throw new ConflictError('A cancelled task cannot be updated');
    }
    if (task.assignees.some((row) => row.employeeId === employeeId)) {
      throw new ConflictError('This employee is already assigned');
    }
    if (task.assignees.length >= tasksConstants.MAX_ASSIGNEES) {
      throw new ConflictError(`A task cannot have more than ${tasksConstants.MAX_ASSIGNEES} assignees`);
    }
    await this.resolveAssignees(
      { assignScope: 'USERS', assigneeIds: [employeeId], projectId: task.projectId },
      actor,
      actorEmployee
    );
    // A non-project personal task that now includes someone else is a shared task.
    const becomesShared =
      !task.projectId && !isCompanyWide(actor) && task.assignScope === 'PERSONAL' && employeeId !== actorEmployee?.id;
    return announce(await tasksModel.addAssignee({
      taskId: id,
      employeeId,
      actorUserId: actor.id,
      guard: unchangedTaskGuard(task),
      assignScope: becomesShared ? 'USERS' : undefined,
    }), 'task.assignee_added', id, actor, { addedEmployeeIds: [employeeId] }, employeeId);
  }

  async removeAssignee(id, employeeId, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    if (!this.canEditTask(task, actor, actorEmployee)) {
      throw new ForbiddenError('You cannot change assignees on this task');
    }
    if (!task.assignees.some((row) => row.employeeId === employeeId)) {
      throw new NotFoundError('Assignee not found');
    }
    if (task.assignees.length === 1) {
      throw new ConflictError('A task must keep at least one assignee');
    }
    return announce(await tasksModel.removeAssignee({
      taskId: id,
      employeeId,
      actorUserId: actor.id,
      guard: unchangedTaskGuard(task),
    }), 'task.assignee_removed', id, actor, {
      removedEmployeeIds: [employeeId],
      previousStatus: task.status,
    }, employeeId);
  }

  async addChecklistItem(id, title, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    this.assertCanCollaborate(task, actor, actorEmployee);
    return announce(await tasksModel.addChecklistItem({ taskId: id, title, actorUserId: actor.id }), 'task.updated', id, actor);
  }

  async updateChecklistItem(id, itemId, payload, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    this.assertCanCollaborate(task, actor, actorEmployee);
    const updated = await tasksModel.updateChecklistItem({ taskId: id, itemId, data: payload });
    if (!updated) {
      throw new NotFoundError('Checklist item not found');
    }
    return announce(updated, 'task.updated', id, actor);
  }

  async addComment(id, body, actor) {
    const { task } = await this.loadVisibleTask(id, actor, { detail: true });
    if (task.status === 'CANCELLED') {
      throw new ConflictError('A cancelled task cannot be updated');
    }
    return announce(await tasksModel.addComment({ taskId: id, body, actorUserId: actor.id }), 'task.commented', id, actor, { comment: body });
  }

  async addProof(id, payload, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    this.assertCanCollaborate(task, actor, actorEmployee);
    const own = actorEmployee && task.assignees.find((row) => row.employeeId === actorEmployee.id);
    const status = own?.status || task.status;
    if (!tasksConstants.PROOF_ALLOWED_STATUSES.includes(status) && !tasksConstants.PROOF_ALLOWED_STATUSES.includes(task.status)) {
      throw new ConflictError('Proof links can be added only while the task is in progress, blocked, or done');
    }
    return announce(await tasksModel.addProof({
      taskId: id,
      url: payload.url,
      label: payload.label,
      actorUserId: actor.id,
    }), 'task.updated', id, actor);
  }

  async deleteProof(id, proofId, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    const proof = task.proofs.find((row) => row.id === proofId);
    if (!proof) {
      throw new NotFoundError('Proof not found');
    }
    if (task.status === 'CANCELLED') {
      throw new ConflictError('A cancelled task cannot be updated');
    }
    if (proof.createdByUserId !== actor.id && !this.canEditTask(task, actor, actorEmployee)) {
      throw new ForbiddenError('You cannot delete this proof');
    }
    return announce(await tasksModel.deleteProof({ taskId: id, proofId, actorUserId: actor.id }), 'task.updated', id, actor);
  }

  async listActivity(id, actor) {
    await this.loadVisibleTask(id, actor);
    return tasksModel.findActivity(id);
  }

  assertCanCollaborate(task, actor, actorEmployee) {
    if (task.status === 'CANCELLED') {
      throw new ConflictError('A cancelled task cannot be updated');
    }
    if (isCompanyWide(actor) || task.createdByUserId === actor.id) {
      return;
    }
    if (actorEmployee && task.assignees.some((row) => row.employeeId === actorEmployee.id)) {
      return;
    }
    throw new ForbiddenError('You cannot update this task');
  }
}

module.exports = new TasksService();
