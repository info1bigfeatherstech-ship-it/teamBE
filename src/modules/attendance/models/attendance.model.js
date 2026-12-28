const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { toDateOnly, formatDateOnly } = require('../../shifts/utils/shift-time');
const { calculateAttendanceDay, eachDate } = require('../utils/attendance-calculator');

const employeeSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  isActive: true,
  department: { select: { id: true, name: true, code: true } },
};

const attendanceInclude = {
  employee: { select: employeeSelect },
  shift: {
    select: { id: true, name: true, code: true, startTime: true, endTime: true, crossesMidnight: true },
  },
};

function assignmentOn(assignments, date) {
  return assignments.find((assignment) => {
    const from = formatDateOnly(assignment.effectiveFrom);
    const to = formatDateOnly(assignment.effectiveTo);
    return from <= date && (!to || to >= date);
  });
}

class AttendanceModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  /**
   * Recalculates one employee inside the caller's transaction.
   * The caller must already hold the employee row lock.
   * Inactive employees are recalculated only on days that have punches.
   */
  async recalculateInTransaction(tx, employee, from, to, now = new Date()) {
    const joining = formatDateOnly(employee.dateOfJoining);
    const start = from < joining ? joining : from;
    if (start > to) {
      return 0;
    }

    const range = { gte: toDateOnly(start), lte: toDateOnly(to) };
    const assignments = await tx.employeeShiftAssignment.findMany({
      where: {
        employeeId: employee.id,
        effectiveFrom: { lte: range.lte },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: range.gte } }],
      },
      include: { shift: true },
    });
    if (assignments.length === 0) {
      return 0;
    }

    const punches = await tx.punch.findMany({
      where: { employeeId: employee.id, shiftDate: range },
      select: { punchedAt: true, shiftDate: true },
      orderBy: { punchedAt: 'asc' },
    });
    const punchesByDate = new Map();
    for (const punch of punches) {
      const key = formatDateOnly(punch.shiftDate);
      if (!punchesByDate.has(key)) {
        punchesByDate.set(key, []);
      }
      punchesByDate.get(key).push(punch);
    }

    let written = 0;
    for (const date of eachDate(start, to)) {
      const assignment = assignmentOn(assignments, date);
      if (!assignment) {
        continue;
      }
      const dayPunches = punchesByDate.get(date) || [];
      if (!employee.isActive && dayPunches.length === 0) {
        continue;
      }

      const result = calculateAttendanceDay({ date, shift: assignment.shift, punches: dayPunches, now });
      if (!result) {
        continue;
      }

      const day = toDateOnly(date);
      await tx.attendanceDay.upsert({
        where: { employeeId_date: { employeeId: employee.id, date: day } },
        create: { employeeId: employee.id, date: day, ...result },
        update: result,
      });
      written += 1;
    }
    return written;
  }

  async recalculateEmployee(employeeId, from, to, now = new Date()) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const [employee] = await tx.$queryRaw`
            SELECT id, is_active AS "isActive", date_of_joining AS "dateOfJoining"
            FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE
          `;
          if (!employee) {
            return 0;
          }
          return this.recalculateInTransaction(tx, employee, from, to, now);
        },
        { timeout: 15000 }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to calculate attendance');
    }
  }

  async findEmployeeIdsForCalculation({ from, to, employeeId, departmentId }) {
    try {
      const range = { gte: toDateOnly(from), lte: toDateOnly(to) };
      const employees = await this.db.employee.findMany({
        where: {
          ...(employeeId ? { id: employeeId } : {}),
          ...(departmentId ? { departmentId } : {}),
          dateOfJoining: { lte: range.lte },
          shiftAssignments: {
            some: {
              effectiveFrom: { lte: range.lte },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: range.gte } }],
            },
          },
          OR: [{ isActive: true }, { punches: { some: { shiftDate: range } } }],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      return employees.map((employee) => employee.id);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to find employees for attendance');
    }
  }

  async findEmployee(where) {
    try {
      return await this.db.employee.findUnique({ where, select: employeeSelect });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async departmentExists(id) {
    try {
      return Boolean(await this.db.department.findUnique({ where: { id }, select: { id: true } }));
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department');
    }
  }

  async findById(id) {
    try {
      return await this.db.attendanceDay.findUnique({ where: { id }, include: attendanceInclude });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch attendance');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const [items, total] = await this.db.$transaction([
        this.db.attendanceDay.findMany({ where, skip, take, orderBy, include: attendanceInclude }),
        this.db.attendanceDay.count({ where }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list attendance');
    }
  }

  async summarize({ employeeWhere, dateRange, skip, take }) {
    try {
      const where = { ...employeeWhere, attendanceDays: { some: { date: dateRange } } };
      const [employees, total] = await this.db.$transaction([
        this.db.employee.findMany({
          where,
          skip,
          take,
          orderBy: [{ employeeCode: 'asc' }, { id: 'asc' }],
          select: employeeSelect,
        }),
        this.db.employee.count({ where }),
      ]);

      const ids = employees.map((employee) => employee.id);
      const dayWhere = { employeeId: { in: ids }, date: dateRange };
      const groups = await this.db.attendanceDay.groupBy({
        by: ['employeeId', 'status'],
        where: dayWhere,
        _count: { _all: true },
        _sum: { workedMinutes: true, lateMinutes: true, earlyLeaveMinutes: true },
      });
      const lateDays = await this.db.attendanceDay.groupBy({
        by: ['employeeId'],
        where: { ...dayWhere, lateMinutes: { gt: 0 } },
        _count: { _all: true },
      });
      const weeklyOffWorked = await this.db.attendanceDay.groupBy({
        by: ['employeeId'],
        where: { ...dayWhere, isWeeklyOff: true, punchCount: { gt: 0 } },
        _count: { _all: true },
      });

      return { employees, total, groups, lateDays, weeklyOffWorked };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to summarize attendance');
    }
  }
}

module.exports = new AttendanceModel();
