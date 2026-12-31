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
} = require('../utils/task-access');
const { statusFromProgress, deriveTaskStatus } = require('../utils/task-progress');
const logger = require('../../../config/logger');

function fieldError(field, message) {
  return new ValidationError('Validation failed', { formErrors: [], fieldErrors: { [field]: [message] } });
}

function loginRole(employee) {
  return employee?.user?.role?.code || null;
}

function isActiveLogin(employee) {
  return Boolean(employee?.user?.isActive);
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

  async requireManagedProject(id, actor) {
    const { project, actorEmployee } = await this.loadVisibleProject(id, actor);
    if (!this.canManageProject(project, actor, actorEmployee)) {
      throw new ForbiddenError('You cannot manage this project team');
    }
    if (!project.isActive) {
      throw new ConflictError('Cannot change an inactive project');
    }
    return { project, actorEmployee };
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

  async requireProjectManagerEmployee(employeeId) {
    const employee = await tasksModel.findEmployee({ id: employeeId });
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

    const needsProject = !isCompanyWide(actor) || scope === 'TEAM' || Boolean(payload.projectId);
    let project = null;
    if (needsProject && !isCompanyWide(actor)) {
      if (!payload.projectId) {
        throw fieldError('projectId', 'projectId is required to assign other people');
      }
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
    return project;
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

    if (payload.managerEmployeeId !== undefined) {
      if (!isCompanyWide(actor)) {
        throw new ForbiddenError('Only ADMIN or HR can change the project manager');
      }
      await this.requireProjectManagerEmployee(payload.managerEmployeeId);
      const mismatchedLead = (project.leads || []).find(
        (row) => row.employee?.reportingManagerId !== payload.managerEmployeeId
      );
      const mismatchedMember = (project.members || []).find(
        (row) => row.employee?.reportingManagerId !== payload.managerEmployeeId
      );
      if (mismatchedLead || mismatchedMember) {
        throw new ConflictError('Every project team lead and member must report to the new project manager');
      }
      changes.managerEmployeeId = payload.managerEmployeeId;
    }

    return tasksModel.updateProject(id, changes);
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
    return tasksModel.updateProject(id, { isActive: false });
  }

  async addProjectLead(projectId, employeeId, actor) {
    const { project } = await this.requireManagedProject(projectId, actor);
    if (!project.managerEmployeeId) {
      throw new ConflictError('Set a project manager before adding team leads');
    }
    const employee = await tasksModel.findEmployee({ id: employeeId });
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
    logger.info('Project team lead added', { projectId, employeeId, actorId: actor.id });
    return tasksModel.addProjectLead({ projectId, employeeId });
  }

  async removeProjectLead(projectId, employeeId, actor) {
    const { project } = await this.requireManagedProject(projectId, actor);
    if (!this.isProjectLead(project, { id: employeeId })) {
      throw new NotFoundError('Project team lead not found');
    }
    const members = await tasksModel.countMembersUnderLead(projectId, employeeId);
    if (members > 0) {
      throw new ConflictError('Move or remove this team lead\'s members before removing the team lead');
    }
    return tasksModel.removeProjectLead({ projectId, employeeId });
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

  async addProjectMember(projectId, payload, actor) {
    const { project } = await this.requireManagedProject(projectId, actor);
    const employeeIds = payload.employeeIds || [payload.employeeId];
    const lead = (project.leads || []).find((row) => row.employeeId === payload.leadEmployeeId);
    if (!lead) {
      throw new NotFoundError('Project team lead not found');
    }
    if (!lead.employee?.isActive) {
      throw new ConflictError('Cannot place a member under an inactive team lead');
    }

    const employees = await tasksModel.findEmployeesByIds(employeeIds);
    if (employees.length !== employeeIds.length) {
      throw new NotFoundError(employeeIds.length === 1 ? 'Employee not found' : 'One or more employees were not found');
    }
    for (const employee of employees) {
      this.assertProjectMemberCandidate(employee, project);
    }

    logger.info('Project members added', {
      projectId,
      employeeIds,
      leadEmployeeId: payload.leadEmployeeId,
      actorId: actor.id,
    });
    return tasksModel.addProjectMembers({
      projectId,
      employeeIds,
      leadEmployeeId: payload.leadEmployeeId,
    });
  }

  async updateProjectMember(projectId, employeeId, payload, actor) {
    const { project } = await this.requireManagedProject(projectId, actor);
    if (!this.isProjectMember(project, { id: employeeId })) {
      throw new NotFoundError('Project member not found');
    }
    const lead = (project.leads || []).find((row) => row.employeeId === payload.leadEmployeeId);
    if (!lead) {
      throw new NotFoundError('Project team lead not found');
    }
    if (payload.leadEmployeeId === employeeId) {
      throw new ConflictError('A member cannot lead themselves on the project');
    }
    return tasksModel.updateProjectMember({
      projectId,
      employeeId,
      leadEmployeeId: payload.leadEmployeeId,
    });
  }

  async removeProjectMember(projectId, employeeId, actor) {
    const { project } = await this.requireManagedProject(projectId, actor);
    if (!this.isProjectMember(project, { id: employeeId })) {
      throw new NotFoundError('Project member not found');
    }
    return tasksModel.removeProjectMember({ projectId, employeeId });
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
    return task;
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
    if (!canAssignOthers(actor)) {
      return [actorEmployee];
    }
    const projectIds =
      actor.roleCode === SYSTEM_ROLE_CODES.MANAGER
        ? await tasksModel.listManagedProjectIds(actorEmployee.id)
        : await tasksModel.listLedProjectIds(actorEmployee.id);
    const ids = new Set([actorEmployee.id]);
    for (const projectId of projectIds) {
      const project = await tasksModel.findProjectById(projectId);
      if (!project?.isActive) {
        continue;
      }
      for (const id of this.assignableIdsForActor(project, actor, actorEmployee)) {
        ids.add(id);
      }
    }
    const employees = await tasksModel.findEmployeesByIds([...ids]);
    return employees.filter((row) => row.isActive);
  }

  async getTaskById(id, actor) {
    const { task } = await this.loadVisibleTask(id, actor, { detail: true });
    return task;
  }

  async updateTask(id, payload, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    if (!this.canEditTask(task, actor, actorEmployee)) {
      throw new ForbiddenError('You cannot update this task');
    }
    if (payload.projectId !== undefined) {
      if (payload.projectId) {
        const project = await this.assertUsableProject(payload.projectId, actor);
        const allowed = this.projectParticipantIds(project);
        if (task.assignees.some((row) => !allowed.has(row.employeeId))) {
          throw new ConflictError('Every current assignee must belong to the new project team');
        }
      } else if (task.assignScope !== 'PERSONAL' && task.assignScope !== 'DEPARTMENT' && !isCompanyWide(actor)) {
        throw new ConflictError('A project task cannot be moved off its project');
      }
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
      { action: 'UPDATED', detail: Object.keys(payload).join(',') }
    );
    if (!updated) {
      throw new NotFoundError('Task not found');
    }
    return updated;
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
    return tasksModel.updateTask(
      id,
      { status: 'CANCELLED', cancelledAt: new Date(), cancelledByUserId: actor.id },
      actor.id,
      { action: 'CANCELLED', detail: task.title }
    );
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
    return tasksModel.updateAssigneeProgress({
      taskId: id,
      employeeId: actorEmployee.id,
      status: next.status,
      progressPercent: next.progressPercent,
      actorUserId: actor.id,
      taskStatus: deriveTaskStatus(nextAssignees),
    });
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
    return tasksModel.addAssignee({ taskId: id, employeeId, actorUserId: actor.id });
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
    return tasksModel.removeAssignee({ taskId: id, employeeId, actorUserId: actor.id });
  }

  async addChecklistItem(id, title, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    this.assertCanCollaborate(task, actor, actorEmployee);
    return tasksModel.addChecklistItem({ taskId: id, title, actorUserId: actor.id });
  }

  async updateChecklistItem(id, itemId, payload, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    this.assertCanCollaborate(task, actor, actorEmployee);
    const updated = await tasksModel.updateChecklistItem({ taskId: id, itemId, data: payload });
    if (!updated) {
      throw new NotFoundError('Checklist item not found');
    }
    return updated;
  }

  async addComment(id, body, actor) {
    const { task } = await this.loadVisibleTask(id, actor, { detail: true });
    if (task.status === 'CANCELLED') {
      throw new ConflictError('A cancelled task cannot be updated');
    }
    return tasksModel.addComment({ taskId: id, body, actorUserId: actor.id });
  }

  async addProof(id, payload, actor) {
    const { task, actorEmployee } = await this.loadVisibleTask(id, actor, { detail: true });
    this.assertCanCollaborate(task, actor, actorEmployee);
    const own = actorEmployee && task.assignees.find((row) => row.employeeId === actorEmployee.id);
    const status = own?.status || task.status;
    if (!tasksConstants.PROOF_ALLOWED_STATUSES.includes(status) && !tasksConstants.PROOF_ALLOWED_STATUSES.includes(task.status)) {
      throw new ConflictError('Proof links can be added only while the task is in progress, blocked, or done');
    }
    return tasksModel.addProof({
      taskId: id,
      url: payload.url,
      label: payload.label,
      actorUserId: actor.id,
    });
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
    return tasksModel.deleteProof({ taskId: id, proofId, actorUserId: actor.id });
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
