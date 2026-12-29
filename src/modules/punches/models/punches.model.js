const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { toDateOnly, formatDateOnly, addDays } = require('../../shifts/utils/shift-time');
const { officeTimeOf, resolveShiftDate } = require('../utils/punch-time');
const attendanceModel = require('../../attendance/models/attendance.model');
const { lockMonths, monthsBetween, assertMonthsOpen } = require('../../months/utils/month-lock');

const punchInclude = {
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      isActive: true,
    },
  },
  shift: {
    select: {
      id: true,
      name: true,
      code: true,
      startTime: true,
      endTime: true,
      crossesMidnight: true,
    },
  },
};

class PunchesModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  async findById(id) {
    try {
      return await this.db.punch.findUnique({ where: { id }, include: punchInclude });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch punch');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const [items, total] = await this.db.$transaction([
        this.db.punch.findMany({ where, skip, take, orderBy, include: punchInclude }),
        this.db.punch.count({ where }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list punches');
    }
  }

  async findAssignmentOnDate(tx, employeeId, dateOnly) {
    const date = toDateOnly(dateOnly);
    return tx.employeeShiftAssignment.findFirst({
      where: {
        employeeId,
        effectiveFrom: { lte: date },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }],
      },
      include: { shift: true },
    });
  }

  /**
   * Locks the employee, resolves the shift for this office time, then stores one immutable punch.
   */
  async record({
    employeeCode,
    punchedAt,
    officeDate,
    method,
    source,
    deviceId,
    siteId,
    vendor,
    rawEventId,
    recordedByUserId,
  }) {
    try {
      return await this.db.$transaction(async (tx) => {
        // Night-shift checkout can belong to the previous day, so lock both months first.
        await lockMonths(tx, monthsBetween(addDays(officeDate, -1), officeDate), 'share');

        const [employee] = await tx.$queryRaw`
          SELECT id, employee_code AS "employeeCode", is_active AS "isActive", date_of_joining AS "dateOfJoining"
          FROM employees WHERE employee_code = ${employeeCode} FOR UPDATE
        `;

        if (!employee) {
          return { status: 'employee_missing' };
        }
        if (!employee.isActive) {
          return { status: 'employee_inactive' };
        }

        const joining = formatDateOnly(employee.dateOfJoining);
        if (officeDate < joining) {
          return { status: 'before_joining' };
        }

        const previousDate = addDays(officeDate, -1);
        const todayAssignment = await this.findAssignmentOnDate(tx, employee.id, officeDate);
        const yesterdayAssignment = await this.findAssignmentOnDate(tx, employee.id, previousDate);
        const resolved = resolveShiftDate({
          officeDate,
          officeTime: officeTimeOf(punchedAt),
          todayAssignment,
          yesterdayAssignment,
        });

        if (!resolved) {
          return { status: 'no_shift' };
        }
        if (resolved.shiftDate < joining) {
          return { status: 'before_joining' };
        }
        await assertMonthsOpen(tx, resolved.shiftDate, resolved.shiftDate);

        if (rawEventId) {
          const sameEvent = await tx.punch.findFirst({ where: { rawEventId } });
          if (sameEvent) {
            return { status: 'duplicate_event' };
          }
        }

        const samePunch = await tx.punch.findFirst({
          where: { employeeId: employee.id, punchedAt, source },
        });
        if (samePunch) {
          return { status: 'duplicate_punch' };
        }

        const punch = await tx.punch.create({
          data: {
            employeeId: employee.id,
            employeeCode: employee.employeeCode,
            punchedAt,
            officeDate: toDateOnly(officeDate),
            shiftDate: toDateOnly(resolved.shiftDate),
            shiftId: resolved.assignment.shiftId,
            method,
            source,
            deviceId: deviceId || null,
            siteId: siteId || null,
            vendor: vendor || null,
            rawEventId: rawEventId || null,
            recordedByUserId: recordedByUserId || null,
          },
          include: punchInclude,
        });

        await attendanceModel.recalculateInTransaction(tx, employee, resolved.shiftDate, resolved.shiftDate);

        return { status: 'ok', punch };
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        return { status: 'duplicate_punch' };
      }
      throw mapPrismaError(error, 'Failed to record punch');
    }
  }
}

module.exports = new PunchesModel();
