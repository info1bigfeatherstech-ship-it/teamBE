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

  async visibleEmployeeIds(actor, actorEmployee) {
    if (isCompanyWide(actor)) {
      return null;
    }
    if (!actorEmployee) {
      return [];
    }
    if (actor.roleCode === SYSTEM_ROLE_CODES.MANAGER) {
      return [actorEmployee.id, ...(await tasksModel.listDescendantIds(actorEmployee.id))];
    }
    if (actor.roleCode === SYSTEM_ROLE_CODES.TEAM_LEAD) {
      const reports = await tasksModel.findDirectReports(actorEmployee.id);
      return [actorEmployee.id, ...reports.map((row) => row.id)];
    }
    return [actorEmployee.id];
  }

  visibilityWhere(actor, actorEmployee, visibleIds) {
    if (isCompanyWide(actor)) {
      return {};
    }
    const or = [{ createdByUserId: actor.id }];
    if (actorEmployee) {
      or.push({ assignees: { some: { employeeId: actorEmployee.id } } });
    }
    if (visibleIds?.length) {
      or.push({ createdByEmployeeId: { in: visibleIds } });
      or.push({ assignees: { some: { employeeId: { in: visibleIds } } } });
    }
    return { OR: or };
  }

  canSeeTask(task, actor, actorEmployee, visibleIds) {
    if (isCompanyWide(actor)) {
      return true;
    }
    if (task.createdByUserId === actor.id) {
      return true;
    }
    if (actorEmployee && task.assignees.some((row) => row.employeeId === actorEmployee.id)) {
      return true;
    }
    if (visibleIds?.includes(task.createdByEmployeeId)) {
      return true;
    }
    return Boolean(visibleIds && task.assignees.some((row) => visibleIds.includes(row.employeeId)));
  }

  async loadVisibleTask(id, actor, { detail = false } = {}) {
    const task = await tasksModel.findTaskById(id, { detail });
    if (!task) {
      throw new NotFoundError('Task not found');
    }
    const actorEmployee = await this.actorEmployee(actor);
    const visibleIds = await this.visibleEmployeeIds(actor, actorEmployee);
    if (!this.canSeeTask(task, actor, actorEmployee, visibleIds)) {
      throw new NotFoundError('Task not found');
    }
    return { task, actorEmployee, visibleIds };
  }

  canEditTask(task, actor, actorEmployee, visibleIds) {
    if (task.status === 'CANCELLED') {
      return false;
    }
    if (isCompanyWide(actor) || task.createdByUserId === actor.id) {
      return true;
    }
    return Boolean(
      actor.roleCode === SYSTEM_ROLE_CODES.MANAGER &&
        visibleIds &&
        task.createdByEmployeeId &&
        visibleIds.includes(task.createdByEmployeeId)
    );
  }

  async resolveAssignees(payload, actor, actorEmployee) {
    const scope = payload.assignScope || (payload.assigneeIds?.length ? 'USERS' : 'PERSONAL');

    if (scope === 'PERSONAL') {
      if (!actorEmployee) {
        throw new ForbiddenError('A linked employee is required to create a personal task');
      }
      return { scope, employeeIds: [actorEmployee.id] };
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
      return { scope, employeeIds: employees.map((row) => row.id) };
    }

    if (!actorEmployee && !isCompanyWide(actor)) {
      throw new NotFoundError('No employee record is linked to this login');
    }

    let employeeIds = [];
    if (scope === 'TEAM') {
      if (!actorEmployee) {
        throw new ForbiddenError('A linked employee is required to assign a team');
      }
      if (actor.roleCode === SYSTEM_ROLE_CODES.MANAGER) {
        employeeIds = await tasksModel.listDescendantIds(actorEmployee.id);
      } else if (actor.roleCode === SYSTEM_ROLE_CODES.TEAM_LEAD) {
        employeeIds = (await tasksModel.findDirectReports(actorEmployee.id)).map((row) => row.id);
      } else if (isCompanyWide(actor)) {
        employeeIds = await tasksModel.listDescendantIds(actorEmployee.id);
      }
      if (employeeIds.length === 0) {
        throw new ConflictError('This team has no active employees');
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
        throw new ConflictError('This team has no active employees');
      }
    } else if (employees.some((row) => !row.isActive)) {
      throw new ConflictError('Cannot assign a task to an inactive employee');
    }

    if (!isCompanyWide(actor)) {
      const allowed = new Set(await this.visibleEmployeeIds(actor, actorEmployee));
      if (employeeIds.some((id) => !allowed.has(id))) {
        throw new ForbiddenError('You can only assign employees in your team');
      }
    }

    return { scope, employeeIds };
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
    const project = await tasksModel.createProject({
      name: payload.name,
      description: payload.description || null,
      createdByUserId: actor.id,
    });
    logger.info('Task project created', { projectId: project.id, actorId: actor.id });
    return project;
  }

  async listProjects(query = {}) {
    const pagination = getPagination(query);
    const where = {};
    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }
    if (query.search) {
      where.name = { contains: query.search, mode: 'insensitive' };
    }
    const { items, total } = await tasksModel.findProjects({
      where,
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'name']: query.sortOrder || 'asc' }, { id: 'asc' }],
    });
    return { items, meta: getPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total }) };
  }

  async getProjectById(id) {
    const project = await tasksModel.findProjectById(id);
    if (!project) {
      throw new NotFoundError('Project not found');
    }
    return project;
  }

  async updateProject(id, payload, actor) {
    if (!canManageProjects(actor)) {
      throw new ForbiddenError('You cannot update a project');
    }
    const current = await this.getProjectById(id);
    if (!isCompanyWide(actor) && current.createdByUserId !== actor.id) {
      throw new NotFoundError('Project not found');
    }
    if (payload.isActive === false && current.isActive) {
      throw new ConflictError('Use DELETE to deactivate a project');
    }
    return tasksModel.updateProject(id, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.description !== undefined ? { description: payload.description } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    });
  }

  async deactivateProject(id, actor) {
    if (!canManageProjects(actor)) {
      throw new ForbiddenError('You cannot deactivate a project');
    }
    const current = await this.getProjectById(id);
    if (!current.isActive) {
      throw new ConflictError('Project is already inactive');
    }
    if (!isCompanyWide(actor) && current.createdByUserId !== actor.id) {
      throw new NotFoundError('Project not found');
    }
    return tasksModel.updateProject(id, { isActive: false });
  }

  async createTask(payload, actor) {
    const actorEmployee = await this.actorEmployee(actor);
    if (!isCompanyWide(actor) && !actorEmployee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    await this.assertProject(payload.projectId);
    const assigned = await this.resolveAssignees(payload, actor, actorEmployee);
    const task = await tasksModel.createTask({
      actorUserId: actor.id,
      assigneeIds: assigned.employeeIds,
      task: {
        title: payload.title,
        description: payload.description || null,
        projectId: payload.projectId || null,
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
    const visibleIds = await this.visibleEmployeeIds(actor, actorEmployee);
    const pagination = getPagination(query);
    const where = { AND: [this.visibilityWhere(actor, actorEmployee, visibleIds), extraWhere] };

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
    const employee = isCompanyWide(actor) ? await this.actorEmployee(actor) : await this.requireLinkedEmployee(actor);
    const visibleIds = await this.visibleEmployeeIds(actor, employee);
    if (isCompanyWide(actor)) {
      return this.listTasks(query, actor);
    }
    return this.listTasks(query, actor, {
      OR: [
        { createdByEmployeeId: { in: visibleIds } },
        { assignees: { some: { employeeId: { in: visibleIds } } } },
      ],
    });
  }

  async listAssignees(actor) {
    const actorEmployee = await this.actorEmployee(actor);
    if (isCompanyWide(actor)) {
      return tasksModel.findActiveEmployees();
    }
    if (!actorEmployee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    const ids = await this.visibleEmployeeIds(actor, actorEmployee);
    return tasksModel.findEmployeesByIds(ids);
  }

  async getTaskById(id, actor) {
    const { task } = await this.loadVisibleTask(id, actor, { detail: true });
    return task;
  }

  async updateTask(id, payload, actor) {
    const { task, actorEmployee, visibleIds } = await this.loadVisibleTask(id, actor, { detail: true });
    if (!this.canEditTask(task, actor, actorEmployee, visibleIds)) {
      throw new ForbiddenError('You cannot update this task');
    }
    if (payload.projectId !== undefined) {
      await this.assertProject(payload.projectId);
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
    const { task, actorEmployee, visibleIds } = await this.loadVisibleTask(id, actor, { detail: true });
    if (task.status === 'CANCELLED') {
      throw new ConflictError('Task is already cancelled');
    }
    const ownPersonal = task.assignScope === 'PERSONAL' && task.createdByUserId === actor.id;
    if (!this.canEditTask(task, actor, actorEmployee, visibleIds) && !ownPersonal) {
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
    const { task, actorEmployee, visibleIds } = await this.loadVisibleTask(id, actor, { detail: true });
    if (!this.canEditTask(task, actor, actorEmployee, visibleIds)) {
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
    await this.resolveAssignees({ assignScope: 'USERS', assigneeIds: [employeeId] }, actor, actorEmployee);
    return tasksModel.addAssignee({ taskId: id, employeeId, actorUserId: actor.id });
  }

  async removeAssignee(id, employeeId, actor) {
    const { task, actorEmployee, visibleIds } = await this.loadVisibleTask(id, actor, { detail: true });
    if (!this.canEditTask(task, actor, actorEmployee, visibleIds)) {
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
    const { task, actorEmployee, visibleIds } = await this.loadVisibleTask(id, actor, { detail: true });
    const proof = task.proofs.find((row) => row.id === proofId);
    if (!proof) {
      throw new NotFoundError('Proof not found');
    }
    if (task.status === 'CANCELLED') {
      throw new ConflictError('A cancelled task cannot be updated');
    }
    if (proof.createdByUserId !== actor.id && !this.canEditTask(task, actor, actorEmployee, visibleIds)) {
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
