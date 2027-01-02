const { resolveTeamScope, scopeRecords } = require('../../../common/security/team-scope');
const correctionsModel = require('../models/corrections.model');
const correctionsConstants = require('../constants/corrections.constants');
const { parsePunchedAt } = require('../../punches/utils/punch-time');
const punchesConstants = require('../../punches/constants/punches.constants');
const { toDateOnly } = require('../../shifts/utils/shift-time');
const { NotFoundError, ConflictError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const logger = require('../../../config/logger');
const { publishAttendanceChanged } = require('../../attendance/utils/attendance-events');

function publishCorrection(correction, actor) {
  return publishAttendanceChanged({
    companyId: correction.companyId,
    employeeId: correction.employeeId,
    shiftDate: correction.shiftDate,
    actorUserId: actor.id,
    data: { reason: 'CORRECTION', correctionId: correction.id, correctionType: correction.type },
  });
}

function dateRange(from, to) {
  const range = {};
  if (from) {
    range.gte = toDateOnly(from);
  }
  if (to) {
    range.lte = toDateOnly(to);
  }
  return range;
}

class CorrectionsService {
  async getStatus() {
    return correctionsModel.getStatus(correctionsConstants.MODULE_NAME);
  }

  assertPunchTime(punchedAt) {
    if (punchedAt.getTime() > Date.now() + punchesConstants.FUTURE_PUNCH_SKEW_MS) {
      throw new ConflictError('Punch time cannot be in the future');
    }
  }

  unwrap(result) {
    if (result.status === 'employee_missing') {
      throw new NotFoundError('Employee not found');
    }
    if (result.status === 'punch_missing') {
      throw new NotFoundError('Punch not found');
    }
    if (result.status === 'before_joining') {
      throw new ConflictError('Punch cannot be before the employee joining date');
    }
    if (result.status === 'no_shift') {
      throw new ConflictError('No shift is assigned to this employee for this punch');
    }
    if (result.status === 'duplicate_punch') {
      throw new ConflictError('This punch is already recorded');
    }
    if (result.status === 'already_ignored') {
      throw new ConflictError('This punch is already ignored');
    }
    if (result.status === 'not_ignored') {
      throw new ConflictError('This punch is not ignored');
    }
    return result.correction;
  }

  async addPunch({ employeeId, punchedAt, reason }, actor) {
    const instant = parsePunchedAt(punchedAt);
    this.assertPunchTime(instant);
    const correction = this.unwrap(
      await correctionsModel.addPunch({
        employeeId,
        punchedAt: instant,
        reason,
        actorId: actor.id,
      })
    );
    logger.info('Punch correction added', {
      correctionId: correction.id,
      employeeId,
      punchId: correction.punchId,
      actorId: actor.id,
    });
    await publishCorrection(correction, actor);
    return correction;
  }

  async ignorePunch({ punchId, reason }, actor) {
    const correction = this.unwrap(
      await correctionsModel.setIgnored({
        punchId,
        ignored: true,
        type: 'IGNORE',
        reason,
        actorId: actor.id,
      })
    );
    logger.info('Punch ignored by correction', {
      correctionId: correction.id,
      punchId,
      actorId: actor.id,
    });
    await publishCorrection(correction, actor);
    return correction;
  }

  async restorePunch({ punchId, reason }, actor) {
    const correction = this.unwrap(
      await correctionsModel.setIgnored({
        punchId,
        ignored: false,
        type: 'RESTORE',
        reason,
        actorId: actor.id,
      })
    );
    logger.info('Ignored punch restored by correction', {
      correctionId: correction.id,
      punchId,
      actorId: actor.id,
    });
    await publishCorrection(correction, actor);
    return correction;
  }

  async getById(id, actor) {
    const correction = await correctionsModel.findById(id, await resolveTeamScope(actor));
    if (!correction) {
      throw new NotFoundError('Correction not found');
    }
    return correction;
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
    if (query.punchId) {
      where.punchId = query.punchId;
    }
    if (query.type) {
      where.type = query.type;
    }
    if (query.from || query.to) {
      where.shiftDate = dateRange(query.from, query.to);
    }

    const { items, total } = await correctionsModel.findMany({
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

  async getOwnEmployee(user) {
    const employee = await correctionsModel.findEmployeeByUserId(user.id);
    if (!employee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    return employee;
  }

  async listOwn(user, query = {}) {
    const employee = await this.getOwnEmployee(user);
    return this.list({ ...query, employeeId: employee.id, punchId: undefined });
  }

  async getOwnById(user, id) {
    const employee = await this.getOwnEmployee(user);
    const correction = await correctionsModel.findById(id);
    if (!correction || correction.employeeId !== employee.id) {
      throw new NotFoundError('Correction not found');
    }
    return correction;
  }
}

module.exports = new CorrectionsService();
