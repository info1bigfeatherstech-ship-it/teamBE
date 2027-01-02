const { resolveTeamScope, scopeRecords } = require('../../../common/security/team-scope');
const leavesModel = require('../models/leaves.model');
const leavesConstants = require('../constants/leaves.constants');
const { daysInRange } = require('../../attendance/utils/attendance-calculator');
const { assertCanDecide, assertCanCancel } = require('../utils/leave-policy');
const { NotFoundError, ConflictError, ValidationError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const logger = require('../../../config/logger');
const settingsService = require('../../settings/services/settings.service');

const { publish } = require('../../../common/events/domain-events');

function publishLeave(action, request, actor, data = {}) {
  return publish({
    type: `leave.${action}`,
    entityId: request.id,
    employeeId: request.employeeId,
    actorUserId: actor.id,
    data,
  });
}

function fieldError(field, message) {
  return new ValidationError('Validation failed', { formErrors: [], fieldErrors: { [field]: [message] } });
}

class LeavesService {
  async getStatus() {
    return leavesModel.getStatus(leavesConstants.MODULE_NAME);
  }

  async assertUniqueType({ name, code }, ownId = null) {
    if (code !== undefined) {
      const sameCode = await leavesModel.findTypeByCode(code);
      if (sameCode && sameCode.id !== ownId) {
        throw new ConflictError(`Leave type code '${code}' already exists`);
      }
    }
    if (name !== undefined) {
      const sameName = await leavesModel.findTypeByName(name);
      if (sameName && sameName.id !== ownId) {
        throw new ConflictError(`Leave type name '${name}' already exists`);
      }
    }
  }

  async createType(payload) {
    await this.assertUniqueType(payload);
    return leavesModel.createType({
      name: payload.name,
      code: payload.code,
      description: payload.description || null,
      isPaid: payload.isPaid !== false,
      allowHalfDay: payload.allowHalfDay !== false,
      allowShortLeave: payload.allowShortLeave === true,
      allowHourlyLeave: payload.allowHourlyLeave === true,
    });
  }

  async getTypeById(id) {
    const type = await leavesModel.findTypeById(id);
    if (!type) {
      throw new NotFoundError('Leave type not found');
    }
    return type;
  }

  async listTypes(query = {}) {
    const pagination = getPagination(query);
    const where = {};
    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }
    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { code: { contains: query.search, mode: 'insensitive' } },
      ];
    }
    const { items, total } = await leavesModel.findTypes({
      where,
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'name']: query.sortOrder || 'asc' }, { id: 'asc' }],
    });
    return {
      items,
      meta: getPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total }),
    };
  }

  async updateType(id, payload) {
    const type = await this.getTypeById(id);
    await this.assertUniqueType(payload, id);
    if (payload.isActive === false && type.isActive) {
      throw new ConflictError('Use DELETE to deactivate a leave type');
    }
    if (
      (payload.isPaid !== undefined && payload.isPaid !== type.isPaid) ||
      (payload.allowHalfDay !== undefined && payload.allowHalfDay !== type.allowHalfDay) ||
      (payload.allowShortLeave !== undefined && payload.allowShortLeave !== type.allowShortLeave) ||
      (payload.allowHourlyLeave !== undefined && payload.allowHourlyLeave !== type.allowHourlyLeave)
    ) {
      const usage = await leavesModel.countTypeUsage(id);
      if (usage.requests > 0 || usage.balances > 0) {
        throw new ConflictError('Paid, half-day, short-leave, and hourly-leave rules cannot change after this leave type has been used');
      }
    }
    return leavesModel.updateType(id, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.code !== undefined ? { code: payload.code } : {}),
      ...(payload.description !== undefined ? { description: payload.description } : {}),
      ...(payload.isPaid !== undefined ? { isPaid: payload.isPaid } : {}),
      ...(payload.allowHalfDay !== undefined ? { allowHalfDay: payload.allowHalfDay } : {}),
      ...(payload.allowShortLeave !== undefined ? { allowShortLeave: payload.allowShortLeave } : {}),
      ...(payload.allowHourlyLeave !== undefined ? { allowHourlyLeave: payload.allowHourlyLeave } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    });
  }

  async deactivateType(id) {
    const type = await this.getTypeById(id);
    if (!type.isActive) {
      throw new ConflictError('Leave type is already inactive');
    }
    if ((await leavesModel.countPendingRequests(id)) > 0) {
      throw new ConflictError('Cannot deactivate a leave type that still has pending requests');
    }
    return leavesModel.updateType(id, { isActive: false });
  }

  async actorEmployee(user) {
    return leavesModel.findEmployee({ userId: user.id });
  }

  async requireOwnEmployee(user) {
    const employee = await this.actorEmployee(user);
    if (!employee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    return employee;
  }

  async getVisibleBalances(employeeId, year, actor) {
    return this.getBalances(employeeId, year, await resolveTeamScope(actor));
  }

  async getVisibleRequest(id, actor) {
    return this.getRequestById(id, await resolveTeamScope(actor));
  }

  async listVisible(query, actor) {
    return this.listRequests(query, await resolveTeamScope(actor));
  }

  async getBalances(employeeId, year, scope) {
    const employee = await leavesModel.findEmployee({ id: employeeId }, scope);
    if (!employee) {
      throw new NotFoundError('Employee not found');
    }
    const rows = await leavesModel.findBalances(employeeId, year);
    return { employee, year, balances: rows };
  }

  async setBalance(payload) {
    const employee = await leavesModel.findEmployee({ id: payload.employeeId });
    if (!employee) {
      throw new NotFoundError('Employee not found');
    }
    const leaveType = await this.getTypeById(payload.leaveTypeId);
    if (!leaveType.isActive) {
      throw new ConflictError('Cannot allocate an inactive leave type');
    }
    if (!leaveType.isPaid) {
      throw new ConflictError('Unpaid leave does not use a balance');
    }
    const result = await leavesModel.upsertBalance(payload);
    if (result.status === 'employee_missing') {
      throw new NotFoundError('Employee not found');
    }
    if (result.status === 'below_used') {
      throw new ConflictError('Allocated days cannot be less than used and pending days');
    }
    return result.balance;
  }

  unwrapCreate(result) {
    if (result.status === 'employee_missing') {
      throw new NotFoundError('Employee not found');
    }
    if (result.status === 'employee_inactive') {
      throw new ConflictError('Cannot apply leave for an inactive employee');
    }
    if (result.status === 'before_joining') {
      throw new ConflictError('Leave cannot start before the joining date');
    }
    if (result.status === 'no_shift') {
      throw new ConflictError(`No shift is assigned on ${result.date}`);
    }
    if (result.status === 'no_working_day') {
      throw new ConflictError(
        result.onHoliday ? 'Leave range has no working day because of a company holiday' : 'Leave range has no working day'
      );
    }
    if (result.status === 'invalid_half_day') {
      throw new ConflictError('Half-day leave must be a single working day');
    }
    if (result.status === 'invalid_short') {
      throw new ConflictError('Short leave must be a single working day');
    }
    if (result.status === 'invalid_hourly') {
      throw new ConflictError('Hourly leave must be a single working day and cannot exceed that shift');
    }
    if (result.status === 'cross_year') {
      throw new ConflictError('Leave cannot cross a calendar year');
    }
    if (result.status === 'overlap') {
      throw new ConflictError('This leave overlaps another pending or approved request');
    }
    if (result.status === 'insufficient_balance') {
      throw new ConflictError(`Not enough leave balance for ${result.year}`);
    }
    return result.request;
  }

  async createRequest(payload, actor, employeeId) {
    if (payload.from > payload.to) {
      throw fieldError('from', 'from cannot be after to');
    }
    if (daysInRange(payload.from, payload.to) > leavesConstants.MAX_REQUEST_DAYS) {
      throw fieldError('to', `Leave range cannot be more than ${leavesConstants.MAX_REQUEST_DAYS} days`);
    }

    const employee = await leavesModel.findEmployee({ id: employeeId });
    if (!employee) {
      throw new NotFoundError('Employee not found');
    }
    const leaveType = await this.getTypeById(payload.leaveTypeId);
    if (!leaveType.isActive) {
      throw new ConflictError('Cannot apply an inactive leave type');
    }
    const dayPart = payload.dayPart || 'FULL';
    const leavePolicy = await settingsService.getLeavePolicy(employee.companyId);
    if ((dayPart === 'FIRST_HALF' || dayPart === 'SECOND_HALF') && !leavePolicy.halfDayEnabled) {
      throw new ConflictError('Half-day leave is disabled for this company');
    }
    if ((dayPart === 'FIRST_HALF' || dayPart === 'SECOND_HALF') && !leaveType.allowHalfDay) {
      throw new ConflictError('This leave type does not allow half-day leave');
    }
    if (dayPart === 'SHORT' && !leavePolicy.shortEnabled) {
      throw new ConflictError('Short leave is disabled for this company');
    }
    if (dayPart === 'SHORT' && !leaveType.allowShortLeave) {
      throw new ConflictError('This leave type does not allow short leave');
    }
    if (dayPart === 'HOURLY' && !leavePolicy.hourlyEnabled) {
      throw new ConflictError('Hourly leave is disabled for this company');
    }
    if (dayPart === 'HOURLY' && !leaveType.allowHourlyLeave) {
      throw new ConflictError('This leave type does not allow hourly leave');
    }
    if (dayPart === 'HOURLY' && Number(payload.hours) > leavePolicy.hourlyMaxHours) {
      throw new ConflictError(`Hourly leave cannot be more than ${leavePolicy.hourlyMaxHours} hours`);
    }

    const request = this.unwrapCreate(
      await leavesModel.createRequest({
        employee,
        leaveType,
        fromDate: payload.from,
        toDate: payload.to,
        dayPart,
        hours: payload.hours,
        reason: payload.reason,
        actorId: actor.id,
        leavePolicy,
      })
    );
    logger.info('Leave request created', { requestId: request.id, employeeId, actorId: actor.id });
    await publishLeave('created', { id: request.id, employeeId }, actor);
    return request;
  }

  async getRequestById(id, scope) {
    const request = await leavesModel.findRequestById(id, scope);
    if (!request) {
      throw new NotFoundError('Leave request not found');
    }
    return request;
  }

  async listRequests(query = {}, scope) {
    const pagination = getPagination(query);
    const where = {};
    if (query.employeeId) {
      where.employeeId = query.employeeId;
    }
    if (query.leaveTypeId) {
      where.leaveTypeId = query.leaveTypeId;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.departmentId) {
      where.employee = { departmentId: query.departmentId };
    }
    if (query.from || query.to) {
      where.AND = [
        ...(query.to ? [{ fromDate: { lte: new Date(`${query.to}T00:00:00.000Z`) } }] : []),
        ...(query.from ? [{ toDate: { gte: new Date(`${query.from}T00:00:00.000Z`) } }] : []),
      ];
    }

    const { items, total } = await leavesModel.findRequests({
      where: scopeRecords(where, scope),
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'createdAt']: query.sortOrder || 'desc' }, { id: 'asc' }],
    });
    return {
      items,
      meta: getPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total }),
    };
  }

  async decide(id, { approve, note }, actor) {
    const current = await this.getVisibleRequest(id, actor);
    const actorEmployee = await this.actorEmployee(actor);
    assertCanDecide(actor, current.employee, actorEmployee?.id);
    if (current.status !== 'PENDING') {
      throw new ConflictError('Only a pending leave request can be decided');
    }
    const result = await leavesModel.decideRequest({
      id,
      approve,
      note,
      actorId: actor.id,
      authorize: (employee) => assertCanDecide(actor, employee, actorEmployee?.id),
    });
    if (result.status === 'missing') {
      throw new NotFoundError('Leave request not found');
    }
    if (result.status === 'not_pending') {
      throw new ConflictError('Only a pending leave request can be decided');
    }
    if (result.status === 'balance_mismatch') {
      throw new ConflictError('Leave balance is inconsistent. Allocate the balance again');
    }
    logger.info(approve ? 'Leave request approved' : 'Leave request rejected', {
      requestId: id,
      actorId: actor.id,
    });
    await publishLeave(approve ? 'approved' : 'rejected', current, actor);
    return result.request;
  }

  async cancel(id, actor, { ownOnly = false } = {}) {
    const current = await this.getRequestById(id);
    const actorEmployee = await this.actorEmployee(actor);
    if (ownOnly && current.employeeId !== actorEmployee?.id) {
      throw new NotFoundError('Leave request not found');
    }
    assertCanCancel(actor, current, actorEmployee?.id);
    const result = await leavesModel.cancelRequest({ id, actorId: actor.id });
    if (result.status === 'missing') {
      throw new NotFoundError('Leave request not found');
    }
    if (result.status === 'not_cancellable') {
      throw new ConflictError('Only a pending or approved leave request can be cancelled');
    }
    if (result.status === 'balance_mismatch') {
      throw new ConflictError('Leave balance is inconsistent. Allocate the balance again');
    }
    logger.info('Leave request cancelled', { requestId: id, actorId: actor.id });
    await publishLeave('cancelled', current, actor, { previousStatus: current.status });
    return result.request;
  }

  async listOwn(user, query = {}) {
    const employee = await this.requireOwnEmployee(user);
    return this.listRequests({ ...query, employeeId: employee.id, departmentId: undefined });
  }

  async getOwnById(user, id) {
    const employee = await this.requireOwnEmployee(user);
    const request = await this.getRequestById(id);
    if (request.employeeId !== employee.id) {
      throw new NotFoundError('Leave request not found');
    }
    return request;
  }

  async ownBalances(user, year) {
    const employee = await this.requireOwnEmployee(user);
    return this.getBalances(employee.id, year);
  }
}

module.exports = new LeavesService();
