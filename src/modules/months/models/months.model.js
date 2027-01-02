const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { toDateOnly } = require('../../shifts/utils/shift-time');
const { BLOCKER_SAMPLE_LIMIT } = require('../constants/months.constants');
const { lockMonths, rangeOf } = require('../utils/month-lock');
const attendanceModel = require('../../attendance/models/attendance.model');
const logger = require('../../../config/logger');
const { scopedWhere, requireCompanyId } = require('../../../common/tenant/context');

const personSelect = { id: true, email: true, firstName: true, lastName: true };

class MonthsModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  async findByMonth(month) {
    try {
      return await this.db.attendanceMonth.findFirst({
        where: scopedWhere({ month }),
        include: {
          closedBy: { select: personSelect },
          reopenedBy: { select: personSelect },
        },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch attendance month');
    }
  }

  async findMany({ year, status }) {
    try {
      const where = scopedWhere({});
      if (year) {
        where.month = { startsWith: `${year}-` };
      }
      if (status === 'CLOSED') {
        where.status = 'CLOSED';
      }
      return await this.db.attendanceMonth.findMany({
        where,
        include: {
          closedBy: { select: personSelect },
          reopenedBy: { select: personSelect },
        },
        orderBy: { month: 'asc' },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list attendance months');
    }
  }

  async collectBlockers(month) {
    const { from, to } = rangeOf(month);
    const range = { gte: toDateOnly(from), lte: toDateOnly(to) };
    const companyId = requireCompanyId();

    try {
      const [pendingLeaves, inProgress, missingPunches, missingShifts, pendingCorrectionRequests] = await this.db.$transaction([
        this.db.leaveRequest.findMany({
          where: {
            companyId,
            status: 'PENDING',
            fromDate: { lte: range.lte },
            toDate: { gte: range.gte },
          },
          select: {
            id: true,
            fromDate: true,
            toDate: true,
            employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          },
          orderBy: { fromDate: 'asc' },
          take: BLOCKER_SAMPLE_LIMIT,
        }),
        this.db.attendanceDay.findMany({
          where: { companyId, date: range, isFinalized: false },
          select: {
            id: true,
            date: true,
            employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          },
          orderBy: { date: 'asc' },
          take: BLOCKER_SAMPLE_LIMIT,
        }),
        this.db.attendanceDay.findMany({
          where: { companyId, date: range, status: 'MISSING_PUNCH' },
          select: {
            id: true,
            date: true,
            employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } },
          },
          orderBy: { date: 'asc' },
          take: BLOCKER_SAMPLE_LIMIT,
        }),
        this.db.employee.findMany({
          where: {
            companyId,
            isActive: true,
            dateOfJoining: { lte: range.lte },
            OR: [
              { punches: { some: { shiftDate: range } } },
              { leaveRequests: { some: { fromDate: { lte: range.lte }, toDate: { gte: range.gte } } } },
            ],
            shiftAssignments: {
              none: {
                effectiveFrom: { lte: range.lte },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: range.gte } }],
              },
            },
          },
          select: { id: true, employeeCode: true, firstName: true, lastName: true },
          orderBy: { employeeCode: 'asc' },
          take: BLOCKER_SAMPLE_LIMIT,
        }),
        this.db.correctionRequest.findMany({
          where: { companyId, status: 'PENDING', shiftDate: range },
          select: { id: true, shiftDate: true, employee: { select: { id: true, employeeCode: true, firstName: true, lastName: true } } },
          orderBy: [{ shiftDate: 'asc' }, { id: 'asc' }],
          take: BLOCKER_SAMPLE_LIMIT,
        }),
      ]);

      const [pendingLeaveCount, inProgressCount, missingPunchCount, missingShiftCount, pendingCorrectionRequestCount] = await this.db.$transaction([
        this.db.leaveRequest.count({
          where: { companyId, status: 'PENDING', fromDate: { lte: range.lte }, toDate: { gte: range.gte } },
        }),
        this.db.attendanceDay.count({ where: { companyId, date: range, isFinalized: false } }),
        this.db.attendanceDay.count({ where: { companyId, date: range, status: 'MISSING_PUNCH' } }),
        this.db.employee.count({
          where: {
            companyId,
            isActive: true,
            dateOfJoining: { lte: range.lte },
            OR: [
              { punches: { some: { shiftDate: range } } },
              { leaveRequests: { some: { fromDate: { lte: range.lte }, toDate: { gte: range.gte } } } },
            ],
            shiftAssignments: {
              none: {
                effectiveFrom: { lte: range.lte },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: range.gte } }],
              },
            },
          },
        }),
        this.db.correctionRequest.count({ where: { companyId, status: 'PENDING', shiftDate: range } }),
      ]);

      return {
        pendingLeaves: { count: pendingLeaveCount, items: pendingLeaves },
        pendingCorrectionRequests: { count: pendingCorrectionRequestCount, items: pendingCorrectionRequests },
        inProgressDays: { count: inProgressCount, items: inProgress },
        missingPunches: { count: missingPunchCount, items: missingPunches },
        missingShifts: { count: missingShiftCount, items: missingShifts },
      };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to collect month blockers');
    }
  }

  async recalculateMonth(month, now = new Date()) {
    const { from, to } = rangeOf(month);
    const employeeIds = await attendanceModel.findEmployeeIdsForCalculation({ from, to });
    const failedEmployeeIds = [];
    const changes = { changed: 0 };
    for (const employeeId of employeeIds) {
      try {
        await attendanceModel.recalculateEmployee(employeeId, from, to, now, changes);
      } catch (error) {
        failedEmployeeIds.push(employeeId);
        logger.error('Month recalculation failed for employee', {
          employeeId,
          month,
          reason: error.message,
        });
      }
    }
    return { employeesProcessed: employeeIds.length - failedEmployeeIds.length, failedEmployeeIds, recordsChanged: changes.changed };
  }

  async blockerCounts(tx, month) {
    const { from, to } = rangeOf(month);
    const range = { gte: toDateOnly(from), lte: toDateOnly(to) };
    const companyId = requireCompanyId();
    const [pendingLeaves, inProgressDays, missingPunches, missingShifts, pendingCorrectionRequests] = await Promise.all([
      tx.leaveRequest.count({
        where: { companyId, status: 'PENDING', fromDate: { lte: range.lte }, toDate: { gte: range.gte } },
      }),
      tx.attendanceDay.count({ where: { companyId, date: range, isFinalized: false } }),
      tx.attendanceDay.count({ where: { companyId, date: range, status: 'MISSING_PUNCH' } }),
      tx.employee.count({
        where: {
          companyId,
          isActive: true,
          dateOfJoining: { lte: range.lte },
          OR: [
            { punches: { some: { shiftDate: range } } },
            { leaveRequests: { some: { fromDate: { lte: range.lte }, toDate: { gte: range.gte } } } },
          ],
          shiftAssignments: {
            none: {
              effectiveFrom: { lte: range.lte },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: range.gte } }],
            },
          },
        },
      }),
      tx.correctionRequest.count({ where: { companyId, status: 'PENDING', shiftDate: range } }),
    ]);
    return { pendingLeaves, pendingCorrectionRequests, inProgressDays, missingPunches, missingShifts };
  }

  async closeMonth({ month, note, actorId }) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const companyId = requireCompanyId();
          const [locked] = await lockMonths(tx, companyId, [month], 'update');
          if (locked.status === 'CLOSED') {
            return { status: 'already_closed' };
          }
          const counts = await this.blockerCounts(tx, month);
          if (counts.pendingLeaves + counts.pendingCorrectionRequests + counts.inProgressDays + counts.missingPunches + counts.missingShifts > 0) {
            return { status: 'blocked', counts };
          }
          const closed = await tx.attendanceMonth.update({
            where: { id: locked.id },
            data: {
              status: 'CLOSED',
              closeNote: note || null,
              closedAt: new Date(),
              closedByUserId: actorId,
            },
            include: {
              closedBy: { select: personSelect },
              reopenedBy: { select: personSelect },
            },
          });
          return { status: 'ok', month: closed };
        },
        { timeout: 15000 }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to close attendance month');
    }
  }

  async reopenMonth({ month, reason, actorId }) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const companyId = requireCompanyId();
          const [locked] = await lockMonths(tx, companyId, [month], 'update');
          if (locked.status !== 'CLOSED') {
            return { status: 'not_closed' };
          }
          const opened = await tx.attendanceMonth.update({
            where: { id: locked.id },
            data: {
              status: 'OPEN',
              reopenReason: reason,
              reopenedAt: new Date(),
              reopenedByUserId: actorId,
            },
            include: {
              closedBy: { select: personSelect },
              reopenedBy: { select: personSelect },
            },
          });
          return { status: 'ok', month: opened };
        },
        { timeout: 15000 }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to reopen attendance month');
    }
  }
}

module.exports = new MonthsModel();
