const { scopeRecords } = require('../../../common/security/team-scope');
const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { scopedWhere, requireCompanyId } = require('../../../common/tenant/context');
const { toDateOnly, formatDateOnly } = require('../../shifts/utils/shift-time');
const { assertDateOpen } = require('../../months/utils/month-lock');
const { defaultCompanySettings } = require('../../settings/constants/settings.constants');
const { MAX_PENDING_REQUESTS } = require('../constants/corrections.constants');
const correctionsModel = require('./corrections.model');

const personSelect = { id: true, email: true, firstName: true, lastName: true };

const requestInclude = {
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      isActive: true,
      reportingManagerId: true,
      userId: true,
    },
  },
  createdBy: { select: personSelect },
  decidedBy: { select: personSelect },
};

/** Carries a failure out of a transaction so earlier writes roll back. */
class Rollback extends Error {
  constructor(result) {
    super(result.status);
    this.result = result;
  }
}

function requestedTimes({ checkInAt, checkOutAt }) {
  return [
    ['checkInAt', checkInAt],
    ['checkOutAt', checkOutAt],
  ].filter(([, at]) => at);
}

class CorrectionRequestsModel {
  get db() {
    return getRequiredPrisma();
  }

  async inTransaction(work, { duplicate, failure }) {
    try {
      return await this.db.$transaction(work, { timeout: 15000 });
    } catch (error) {
      if (error instanceof Rollback) {
        return error.result;
      }
      if (duplicate && error?.code === 'P2002') {
        return { status: duplicate };
      }
      throw mapPrismaError(error, failure);
    }
  }

  /** Locks in the shared order: month, employee, request. */
  async lockRequest(tx, id, authorize) {
    const companyId = requireCompanyId();
    const current = await tx.correctionRequest.findFirst({ where: { id, companyId } });
    if (!current) {
      return { status: 'missing' };
    }
    await assertDateOpen(tx, companyId, formatDateOnly(current.shiftDate));
    const employee = await correctionsModel.lockEmployee(tx, current.employeeId);
    if (!employee) {
      return { status: 'missing' };
    }
    authorize(employee, current);
    const [locked] = await tx.$queryRaw`
      SELECT id, status FROM correction_requests
      WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
    `;
    if (!locked) {
      return { status: 'missing' };
    }
    if (locked.status !== 'PENDING') {
      return { status: 'not_pending' };
    }
    return { status: 'ok', current, employee };
  }

  async create({ employeeId, shiftDate, checkInAt, checkOutAt, reason, actorId }) {
    return this.inTransaction(
      async (tx) => {
        const companyId = requireCompanyId();
        await assertDateOpen(tx, companyId, shiftDate);
        const employee = await correctionsModel.lockEmployee(tx, employeeId);
        if (!employee || employee.userId !== actorId) {
          return { status: 'employee_missing' };
        }
        if (!employee.isActive) {
          return { status: 'employee_inactive' };
        }
        if (shiftDate < formatDateOnly(employee.dateOfJoining)) {
          return { status: 'before_joining' };
        }
        if (!(await correctionsModel.findAssignmentOnDate(tx, employee.id, shiftDate))) {
          return { status: 'no_shift' };
        }

        const pending = { companyId, employeeId, status: 'PENDING' };
        if (await tx.correctionRequest.count({ where: { ...pending, shiftDate: toDateOnly(shiftDate) } })) {
          return { status: 'pending_exists' };
        }
        if ((await tx.correctionRequest.count({ where: pending })) >= MAX_PENDING_REQUESTS) {
          return { status: 'too_many_pending' };
        }

        for (const [field, at] of requestedTimes({ checkInAt, checkOutAt })) {
          const checked = await correctionsModel.checkNewPunch(tx, employee, at, shiftDate);
          if (checked.status !== 'ok') {
            return { status: checked.status, field };
          }
        }

        if (checkInAt && checkOutAt) {
          const settings =
            (await tx.companySetting.findFirst({
              where: { companyId },
              select: { attendanceRepeatPunchMinutes: true },
            })) || defaultCompanySettings();
          const minutes = settings.attendanceRepeatPunchMinutes;
          if (checkOutAt - checkInAt < minutes * 60 * 1000) {
            return { status: 'too_close', minutes };
          }
        }

        const request = await tx.correctionRequest.create({
          data: {
            companyId,
            employeeId,
            shiftDate: toDateOnly(shiftDate),
            checkInAt,
            checkOutAt,
            reason,
            createdByUserId: actorId,
          },
          include: requestInclude,
        });
        return { status: 'ok', request };
      },
      { duplicate: 'pending_exists', failure: 'Failed to create correction request' }
    );
  }

  async decide({ id, approve, note, actorId, authorize }) {
    return this.inTransaction(
      async (tx) => {
        const locked = await this.lockRequest(tx, id, authorize);
        if (locked.status !== 'ok') {
          return locked;
        }
        const { current, employee } = locked;
        const correctionIds = [];
        if (approve) {
          for (const [field, punchedAt] of requestedTimes(current)) {
            const added = await correctionsModel.addPunchInTransaction(tx, employee, {
              punchedAt,
              reason: current.reason,
              actorId,
              expectedShiftDate: formatDateOnly(current.shiftDate),
            });
            if (added.status !== 'ok') {
              throw new Rollback({ status: added.status, field });
            }
            correctionIds.push(added.correction.id);
          }
        }

        const request = await tx.correctionRequest.update({
          where: { id },
          data: {
            status: approve ? 'APPROVED' : 'REJECTED',
            decisionNote: note || null,
            decidedByUserId: actorId,
            decidedAt: new Date(),
            correctionIds,
          },
          include: requestInclude,
        });
        return { status: 'ok', request };
      },
      { duplicate: 'duplicate_punch', failure: 'Failed to decide correction request' }
    );
  }

  async cancel({ id, actorId }) {
    return this.inTransaction(
      async (tx) => {
        const locked = await this.lockRequest(tx, id, (employee) => {
          if (employee.userId !== actorId) {
            throw new Rollback({ status: 'missing' });
          }
        });
        if (locked.status !== 'ok') {
          return locked;
        }
        const request = await tx.correctionRequest.update({
          where: { id },
          data: { status: 'CANCELLED', cancelledAt: new Date() },
          include: requestInclude,
        });
        return { status: 'ok', request };
      },
      { failure: 'Failed to cancel correction request' }
    );
  }

  async findById(id, scope) {
    try {
      return await this.db.correctionRequest.findFirst({
        where: scopedWhere(scopeRecords({ id }, scope)),
        include: requestInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch correction request');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.correctionRequest.findMany({ where: scoped, skip, take, orderBy, include: requestInclude }),
        this.db.correctionRequest.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list correction requests');
    }
  }
}

module.exports = new CorrectionRequestsModel();
