const { resolveTeamScope, scopeRecords } = require('../../../common/security/team-scope');
const punchesModel = require('../models/punches.model');
const punchesConstants = require('../constants/punches.constants');
const { officeDateOf, officeDayStart, officeDayEnd, parsePunchedAt } = require('../utils/punch-time');
const { NotFoundError, ConflictError, ForbiddenError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const { publishAttendanceChanged } = require('../../attendance/utils/attendance-events');
const { formatDateOnly } = require('../../shifts/utils/shift-time');
const { selfPunchState } = require('../utils/self-punch');
const logger = require('../../../config/logger');

const DISABLED_MESSAGE = 'Self check-in is disabled for this company';

function publishPunch(punch, actor) {
  return publishAttendanceChanged({
    companyId: punch.companyId,
    employeeId: punch.employeeId,
    shiftDate: punch.shiftDate,
    actorUserId: actor?.id,
    data: { reason: 'PUNCH', punchId: punch.id, source: punch.source },
  });
}

class PunchesService {
  async getStatus() {
    return punchesModel.getStatus(punchesConstants.MODULE_NAME);
  }

  async recordPunch(payload, actor, { allowTerminal = false } = {}) {
    if (payload.source === 'TERMINAL' && !allowTerminal) {
      throw new ConflictError('Terminal punches must come from an office machine adapter');
    }

    if (
      payload.method === punchesConstants.SELF_PUNCH_METHOD ||
      punchesConstants.SELF_PUNCH_SOURCES.includes(payload.source)
    ) {
      throw new ConflictError('Self check-in punches can only be recorded by the employee');
    }

    const punchedAt = parsePunchedAt(payload.punchedAt);
    if (punchedAt.getTime() > Date.now() + punchesConstants.FUTURE_PUNCH_SKEW_MS) {
      throw new ConflictError('Punch time cannot be in the future');
    }

    const officeDate = officeDateOf(punchedAt);

    const result = await punchesModel.record({
      employeeCode: payload.employeeCode,
      punchedAt,
      officeDate,
      method: payload.method,
      source: payload.source,
      deviceId: payload.deviceId,
      siteId: payload.siteId,
      vendor: payload.vendor,
      rawEventId: payload.rawEventId,
      recordedByUserId: actor?.id || null,
    });

    const punch = this.unwrap(result);
    await publishPunch(punch, actor);
    return punch;
  }

  unwrap(result) {
    if (result.status === 'self_disabled') {
      throw new ForbiddenError(DISABLED_MESSAGE);
    }
    if (result.status === 'already_checked_in') {
      throw new ConflictError('You have already checked in for this shift');
    }
    if (result.status === 'not_checked_in') {
      throw new ConflictError('You must check in before checking out');
    }
    if (result.status === 'window_closed') {
      throw new ConflictError(
        `The check-out window for ${result.shiftDate} has closed. Submit a correction request instead`,
        { shiftDate: result.shiftDate }
      );
    }
    if (result.status === 'too_soon') {
      throw new ConflictError('It is too soon after your last punch to check out', { availableAt: result.availableAt });
    }
    if (result.status === 'employee_missing') {
      throw new NotFoundError('Employee not found');
    }
    if (result.status === 'employee_inactive') {
      throw new ConflictError('Cannot record a punch for an inactive employee');
    }
    if (result.status === 'before_joining') {
      throw new ConflictError('Punch cannot be before the employee joining date');
    }
    if (result.status === 'no_shift') {
      throw new ConflictError('No shift is assigned to this employee for this punch');
    }
    if (result.status === 'duplicate_event') {
      throw new ConflictError('This machine event is already recorded');
    }
    if (result.status === 'duplicate_punch') {
      throw new ConflictError('This punch is already recorded');
    }

    return result.punch;
  }

  async getOwnEmployee(user) {
    const employee = await punchesModel.findEmployeeByUserId(user.id);
    if (!employee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    return employee;
  }

  async recordSelfPunch({ action, source }, actor) {
    await this.getOwnEmployee(actor);
    const result = await punchesModel.record({ selfAction: action, source, recordedByUserId: actor.id });
    if (result.status === 'employee_missing') {
      throw new NotFoundError('No employee record is linked to this login');
    }
    const punch = this.unwrap(result);
    logger.info('Self punch recorded', { punchId: punch.id, employeeId: punch.employeeId, action, source });
    await publishPunch(punch, actor);
    return punch;
  }

  async getToday(user) {
    const employee = await this.getOwnEmployee(user);
    const now = new Date();
    const today = await punchesModel.readToday(employee, now);
    const current = selfPunchState(today.punches, today.repeatPunchMinutes);

    let blockedReason = null;
    if (!today.enabled) {
      blockedReason = 'DISABLED';
    } else if (!employee.isActive) {
      blockedReason = 'EMPLOYEE_INACTIVE';
    } else if (!today.shiftDate) {
      blockedReason = 'NO_SHIFT';
    } else if (today.shiftDate < formatDateOnly(employee.dateOfJoining)) {
      blockedReason = 'BEFORE_JOINING';
    } else if (today.monthClosed) {
      blockedReason = 'MONTH_CLOSED';
    }

    return {
      ...current,
      enabled: today.enabled,
      serverTime: now,
      shiftDate: today.shiftDate,
      shift: today.shift,
      punches: today.punches,
      blockedReason,
      nextAction: blockedReason ? null : current.nextAction,
      checkOutAvailableAt: blockedReason ? null : current.checkOutAvailableAt,
    };
  }

  async listOwn(user, query = {}) {
    const employee = await this.getOwnEmployee(user);
    return this.list({ ...query, employeeId: employee.id, employeeCode: undefined });
  }

  async getPunchById(id, actor) {
    const punch = await punchesModel.findById(id, await resolveTeamScope(actor));
    if (!punch) {
      throw new NotFoundError('Punch not found');
    }
    return punch;
  }

  async listPunches(query = {}, actor) {
    return this.list(query, await resolveTeamScope(actor));
  }

  async list(query = {}, scope) {
    const pagination = getPagination(query);
    const where = {};

    if (query.employeeId) {
      where.employeeId = query.employeeId;
    }
    if (query.employeeCode) {
      where.employeeCode = query.employeeCode;
    }
    if (query.source) {
      where.source = query.source;
    }
    if (query.method) {
      where.method = query.method;
    }
    if (typeof query.isIgnored === 'boolean') {
      where.isIgnored = query.isIgnored;
    }
    if (query.from || query.to) {
      where.punchedAt = {};
      if (query.from) {
        where.punchedAt.gte = officeDayStart(query.from);
      }
      if (query.to) {
        where.punchedAt.lte = officeDayEnd(query.to);
      }
    }

    const { items, total } = await punchesModel.findMany({
      where: scopeRecords(where, scope),
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'punchedAt']: query.sortOrder || 'desc' }, { id: 'asc' }],
    });

    return {
      items,
      meta: getPaginationMeta({
        page: pagination.page,
        pageSize: pagination.pageSize,
        total,
      }),
    };
  }
}

module.exports = new PunchesService();
