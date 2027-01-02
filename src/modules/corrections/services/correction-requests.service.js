const { resolveTeamScope, scopeRecords } = require('../../../common/security/team-scope');
const requestsModel = require('../models/correction-requests.model');
const correctionsModel = require('../models/corrections.model');
const correctionsService = require('./corrections.service');
const { MAX_PENDING_REQUESTS } = require('../constants/corrections.constants');
const { parsePunchedAt } = require('../../punches/utils/punch-time');
const { toDateOnly, formatDateOnly, todayInCompany } = require('../../shifts/utils/shift-time');
const { canDecide } = require('../../leaves/utils/leave-policy');
const { NotFoundError, ConflictError, ForbiddenError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const { publish } = require('../../../common/events/domain-events');
const { publishAttendanceChanged } = require('../../attendance/utils/attendance-events');
const logger = require('../../../config/logger');

const NOT_FOUND = 'Correction request not found';

function assertCanDecide(actor, employee, request, actorEmployeeId) {
  if ((employee.userId && employee.userId === actor.id) || request.createdByUserId === actor.id) {
    throw new ForbiddenError('You cannot decide your own correction request');
  }
  if (!canDecide(actor, employee, actorEmployeeId)) {
    throw new ForbiddenError('You cannot decide this correction request');
  }
}

function publishRequest(action, request, actor) {
  return publish({
    type: `correction_request.${action}`,
    companyId: request.companyId,
    entityId: request.id,
    employeeId: request.employeeId,
    actorUserId: actor.id,
    data: {
      shiftDate: formatDateOnly(request.shiftDate),
      status: request.status,
      checkInAt: request.checkInAt,
      checkOutAt: request.checkOutAt,
      reason: request.reason,
      decisionNote: request.decisionNote,
      correctionIds: request.correctionIds,
      createdByUserId: request.createdByUserId,
    },
  });
}

class CorrectionRequestsService {
  unwrap(result, { deciding = false } = {}) {
    const details = result.field ? { field: result.field } : null;
    const label = result.field || 'Punch time';
    switch (result.status) {
      case 'ok':
        return result.request;
      case 'missing':
        throw new NotFoundError(NOT_FOUND);
      case 'employee_missing':
        throw new NotFoundError('No employee record is linked to this login');
      case 'employee_inactive':
        throw new ConflictError('Cannot request a correction for an inactive employee');
      case 'before_joining':
        throw new ConflictError('Correction cannot be before the employee joining date', details);
      case 'no_shift':
        throw new ConflictError('No shift is assigned to this employee on this date');
      case 'outside_shift':
        throw new ConflictError(`${label} does not fall within this shift date`, details);
      case 'duplicate_punch':
        throw new ConflictError('A punch is already recorded at this time', details);
      case 'too_close':
        throw new ConflictError(`checkOutAt must be at least ${result.minutes} minute(s) after checkInAt`, {
          field: 'checkOutAt',
        });
      case 'pending_exists':
        throw new ConflictError('A correction request for this date is already pending');
      case 'too_many_pending':
        throw new ConflictError(`You cannot have more than ${MAX_PENDING_REQUESTS} pending correction requests`);
      case 'not_pending':
        throw new ConflictError(`Only a pending correction request can be ${deciding ? 'decided' : 'cancelled'}`);
      default:
        throw new Error(`Unknown correction request result: ${result.status}`);
    }
  }

  async createOwn(payload, actor) {
    const employee = await correctionsService.getOwnEmployee(actor);
    if (!employee.isActive) {
      this.unwrap({ status: 'employee_inactive' });
    }
    if (payload.shiftDate > todayInCompany()) {
      throw new ConflictError('Shift date cannot be in the future');
    }
    const checkInAt = payload.checkInAt ? parsePunchedAt(payload.checkInAt) : null;
    const checkOutAt = payload.checkOutAt ? parsePunchedAt(payload.checkOutAt) : null;
    for (const at of [checkInAt, checkOutAt]) {
      if (at) {
        correctionsService.assertPunchTime(at);
      }
    }

    const request = this.unwrap(
      await requestsModel.create({
        employeeId: employee.id,
        shiftDate: payload.shiftDate,
        checkInAt,
        checkOutAt,
        reason: payload.reason,
        actorId: actor.id,
      })
    );
    logger.info('Correction request created', { requestId: request.id, employeeId: employee.id, actorId: actor.id });
    await publishRequest('created', request, actor);
    return request;
  }

  async find(id, scope) {
    const request = await requestsModel.findById(id, scope);
    if (!request) {
      throw new NotFoundError(NOT_FOUND);
    }
    return request;
  }

  async getById(id, actor) {
    return this.find(id, await resolveTeamScope(actor));
  }

  async listVisible(query, actor) {
    return this.list(query, await resolveTeamScope(actor));
  }

  async list(query = {}, scope) {
    const pagination = getPagination(query);
    const where = {};
    if (query.employeeId) {
      where.employeeId = query.employeeId;
    }
    if (query.status) {
      where.status = query.status;
    }
    if (query.departmentId) {
      where.employee = { departmentId: query.departmentId };
    }
    if (query.from || query.to) {
      where.shiftDate = {
        ...(query.from ? { gte: toDateOnly(query.from) } : {}),
        ...(query.to ? { lte: toDateOnly(query.to) } : {}),
      };
    }
    const { items, total } = await requestsModel.findMany({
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

  async listOwn(user, query = {}) {
    const employee = await correctionsService.getOwnEmployee(user);
    return this.list({ ...query, employeeId: employee.id, departmentId: undefined });
  }

  async getOwnById(user, id) {
    const employee = await correctionsService.getOwnEmployee(user);
    const request = await this.find(id);
    if (request.employeeId !== employee.id) {
      throw new NotFoundError(NOT_FOUND);
    }
    return request;
  }

  async cancelOwn(id, actor) {
    const current = await this.getOwnById(actor, id);
    if (current.status !== 'PENDING') {
      this.unwrap({ status: 'not_pending' });
    }
    const request = this.unwrap(await requestsModel.cancel({ id, actorId: actor.id }));
    logger.info('Correction request cancelled', { requestId: id, actorId: actor.id });
    await publishRequest('cancelled', request, actor);
    return request;
  }

  async decide(id, { approve, note }, actor) {
    const current = await this.getById(id, actor);
    const actorEmployee = await correctionsModel.findEmployeeByUserId(actor.id);
    const actorEmployeeId = actorEmployee?.isActive ? actorEmployee.id : null;
    const authorize = (employee, request) => assertCanDecide(actor, employee, request, actorEmployeeId);
    authorize(current.employee, current);
    if (current.status !== 'PENDING') {
      this.unwrap({ status: 'not_pending' }, { deciding: true });
    }

    // authorize runs again after the lock because the reporting manager may have changed.
    const request = this.unwrap(
      await requestsModel.decide({ id, approve, note, actorId: actor.id, authorize }),
      { deciding: true }
    );
    const action = approve ? 'approved' : 'rejected';
    logger.info(`Correction request ${action}`, { requestId: id, actorId: actor.id });
    await publishRequest(action, request, actor);
    if (approve) {
      await publishAttendanceChanged({
        companyId: request.companyId,
        employeeId: request.employeeId,
        shiftDate: request.shiftDate,
        actorUserId: actor.id,
        data: { reason: 'CORRECTION_REQUEST', correctionRequestId: request.id, correctionIds: request.correctionIds },
      });
    }
    return request;
  }
}

module.exports = new CorrectionRequestsService();
