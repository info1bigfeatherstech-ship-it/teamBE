const { scopeRecords } = require('../../../common/security/team-scope');
const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { toDateOnly, formatDateOnly } = require('../../shifts/utils/shift-time');
const { calculateAttendanceDay, eachDate } = require('../utils/attendance-calculator');
const { lockMonths, monthsBetween, closedMonthsIn, monthOf } = require('../../months/utils/month-lock');
const { scopedWhere, getCompanyId, getTenant, runWithTenantAsync } = require('../../../common/tenant/context');
const { ConflictError } = require('../../../common/errors/AppError');
const settingsService = require('../../settings/services/settings.service');

function employeeCompanyId(employee) {
  const companyId = employee?.companyId || getCompanyId();
  if (!companyId) {
    throw new ConflictError('Company is required to calculate attendance');
  }
  return companyId;
}

async function resolveEmployeeCompanyId(tx, employeeId) {
  const tenantCompanyId = getCompanyId();
  if (tenantCompanyId) {
    return tenantCompanyId;
  }
  const employee = await tx.employee.findUnique({
    where: { id: employeeId },
    select: { companyId: true },
  });
  return employee?.companyId || null;
}

async function lockEmployeeRow(tx, employeeId) {
  const companyId = getCompanyId();
  const [employee] = companyId
    ? await tx.$queryRaw`
        SELECT id, company_id AS "companyId", is_active AS "isActive", date_of_joining AS "dateOfJoining"
        FROM employees WHERE id = ${employeeId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
      `
    : await tx.$queryRaw`
        SELECT id, company_id AS "companyId", is_active AS "isActive", date_of_joining AS "dateOfJoining"
        FROM employees WHERE id = ${employeeId}::uuid FOR UPDATE
      `;
  return employee || null;
}

const employeeSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  isActive: true,
  department: { select: { id: true, name: true, code: true } },
};

const attendanceInclude = {
  holiday: { select: { id: true, name: true } },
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

/** Loads the company-wide inputs once so many employees can share them. */
async function loadCompanyContext(tx, companyId, from, to, policy) {
  const closed = new Set(await closedMonthsIn(tx, companyId, from, to));
  const company = await tx.company.findUnique({
    where: { id: companyId },
    select: { timezone: true, code: true },
  });
  if (!company) {
    throw new ConflictError('Company is required to calculate attendance');
  }
  const holidays = await tx.holiday.findMany({
    where: { companyId, date: { gte: toDateOnly(from), lte: toDateOnly(to) } },
    select: { id: true, date: true },
  });
  return {
    closed,
    company,
    holidays: new Map(holidays.map((holiday) => [formatDateOnly(holiday.date), holiday])),
    policy: policy || (await settingsService.getAttendancePolicy(companyId)),
  };
}

function groupByEmployee(items) {
  const map = new Map();
  for (const item of items) {
    if (!map.has(item.employeeId)) {
      map.set(item.employeeId, []);
    }
    map.get(item.employeeId).push(item);
  }
  return map;
}

function comparable(value) {
  if (value === undefined || value === null) {
    return null;
  }
  return value instanceof Date ? value.getTime() : value;
}

/** True when recalculation would alter a stored day. The calculation time is ignored. */
function dayChanged(existing, result) {
  if (!existing) {
    return true;
  }
  return Object.keys(result).some(
    (key) => key !== 'calculatedAt' && comparable(existing[key]) !== comparable(result[key])
  );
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
   * Inactive employees are recalculated only on days that have counted punches,
   * or that already have an attendance row. A provisional day that no longer applies is removed.
   * When `changes` is given, changes.changed counts the days that were really altered.
   */
  async recalculateInTransaction(tx, employee, from, to, now = new Date(), changes = null) {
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
      where: { employeeId: employee.id, shiftDate: range, isIgnored: false },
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

    const approvedLeaves = await tx.leaveRequest.findMany({
      where: {
        employeeId: employee.id,
        status: 'APPROVED',
        fromDate: { lte: range.lte },
        toDate: { gte: range.gte },
      },
      select: { id: true, fromDate: true, toDate: true, dayPart: true, hours: true },
    });
    const leaveOn = (date) =>
      approvedLeaves.find((leave) => {
        const from = formatDateOnly(leave.fromDate);
        const to = formatDateOnly(leave.toDate);
        return from <= date && to >= date;
      }) || null;

    const existingRows = await tx.attendanceDay.findMany({
      where: { employeeId: employee.id, date: range },
      ...(changes ? {} : { select: { id: true, date: true, isFinalized: true } }),
    });
    const existingByDate = new Map(existingRows.map((row) => [formatDateOnly(row.date), row]));
    const markChanged = () => {
      if (changes) {
        changes.changed += 1;
      }
    };
    const existingDays = new Set(existingRows.map((row) => formatDateOnly(row.date)));
    const openDays = new Map(
      existingRows.filter((row) => !row.isFinalized).map((row) => [formatDateOnly(row.date), row.id])
    );
    const dropOpenDay = async (date) => {
      if (openDays.has(date)) {
        await tx.attendanceDay.delete({ where: { id: openDays.get(date) } });
        markChanged();
      }
    };

    const companyId = employeeCompanyId(employee);
    if (changes) {
      changes.companyId = companyId;
    }
    const { closed, company, holidays, policy } = await loadCompanyContext(tx, companyId, start, to);
    const tenant = getTenant() || {};

    return runWithTenantAsync(
      {
        ...tenant,
        companyId: tenant.companyId || companyId,
        companyCode: tenant.companyCode || company.code,
        timezone: company.timezone,
        platformAdmin: false,
      },
      async () => {
        let written = 0;
        for (const date of eachDate(start, to)) {
          if (closed.has(monthOf(date))) {
            continue;
          }
          const assignment = assignmentOn(assignments, date);
          if (!assignment) {
            continue;
          }
          const dayPunches = punchesByDate.get(date) || [];
          // Inactive staff are not marked absent on days they never had a record.
          // An open empty day is dropped. A finalized day is recalculated after every counted punch is ignored.
          if (!employee.isActive && dayPunches.length === 0) {
            if (!existingDays.has(date) || openDays.has(date)) {
              await dropOpenDay(date);
              continue;
            }
          }

          const result = calculateAttendanceDay({
            date,
            shift: assignment.shift,
            punches: dayPunches,
            leave: leaveOn(date),
            holiday: holidays.get(date) || null,
            now,
            policy,
          });
          if (!result) {
            await dropOpenDay(date);
            continue;
          }

          const day = toDateOnly(date);
          await tx.attendanceDay.upsert({
            where: { employeeId_date: { employeeId: employee.id, date: day } },
            create: { companyId, employeeId: employee.id, date: day, ...result },
            update: result,
          });
          written += 1;
          if (changes && dayChanged(existingByDate.get(date), result)) {
            markChanged();
          }
        }
        return written;
      }
    );
  }

  /**
   * Refreshes existing attendance rows of one date after a holiday change, using
   * the same rules as recalculateInTransaction but batched across employees.
   * Days without a row pick up the change when they are first calculated.
   * The caller must hold the exclusive month lock and the employee row locks.
   */
  async recalculateExistingDay(tx, companyId, date, employees, policy, now = new Date()) {
    if (employees.length === 0) {
      return 0;
    }
    const context = await loadCompanyContext(tx, companyId, date, date, policy);
    const day = toDateOnly(date);
    const owned = { companyId, employeeId: { in: employees.map((employee) => employee.id) } };
    const [assignments, punches, leaves, rows] = await Promise.all([
      tx.employeeShiftAssignment.findMany({
        where: { ...owned, effectiveFrom: { lte: day }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: day } }] },
        include: { shift: true },
      }),
      tx.punch.findMany({
        where: { ...owned, shiftDate: day, isIgnored: false },
        select: { employeeId: true, punchedAt: true },
        orderBy: { punchedAt: 'asc' },
      }),
      tx.leaveRequest.findMany({
        where: { ...owned, status: 'APPROVED', fromDate: { lte: day }, toDate: { gte: day } },
        select: { id: true, employeeId: true, dayPart: true, hours: true },
      }),
      tx.attendanceDay.findMany({
        where: { ...owned, date: day },
        select: { id: true, employeeId: true, isFinalized: true },
      }),
    ]);
    const assignmentsBy = groupByEmployee(assignments);
    const punchesBy = groupByEmployee(punches);
    const leavesBy = groupByEmployee(leaves);
    const rowBy = new Map(rows.map((row) => [row.employeeId, row]));
    const tenant = getTenant() || {};

    const results = await runWithTenantAsync(
      { ...tenant, companyId, companyCode: context.company.code, timezone: context.company.timezone, platformAdmin: false },
      async () =>
        employees.map((employee) => {
          const row = rowBy.get(employee.id);
          const assignment = assignmentOn(assignmentsBy.get(employee.id) || [], date);
          if (!row || !assignment || date < formatDateOnly(employee.dateOfJoining)) {
            return null;
          }
          const dayPunches = punchesBy.get(employee.id) || [];
          if (!employee.isActive && dayPunches.length === 0 && !row.isFinalized) {
            return { id: row.id, result: null };
          }
          const result = calculateAttendanceDay({
            date,
            shift: assignment.shift,
            punches: dayPunches,
            leave: (leavesBy.get(employee.id) || [])[0] || null,
            holiday: context.holidays.get(date) || null,
            now,
            policy: context.policy,
          });
          return { id: row.id, result };
        })
    );

    // Employees on the same shift without punches share one result, so write them together.
    const dropped = [];
    const batches = new Map();
    for (const entry of results.filter(Boolean)) {
      if (!entry.result) {
        dropped.push(entry.id);
        continue;
      }
      const key = JSON.stringify(entry.result);
      if (!batches.has(key)) {
        batches.set(key, { data: entry.result, ids: [] });
      }
      batches.get(key).ids.push(entry.id);
    }
    if (dropped.length > 0) {
      await tx.attendanceDay.deleteMany({ where: { companyId, id: { in: dropped } } });
    }
    let written = 0;
    for (const batch of batches.values()) {
      const { count } = await tx.attendanceDay.updateMany({ where: { companyId, id: { in: batch.ids } }, data: batch.data });
      written += count;
    }
    return written;
  }

  async recalculateEmployee(employeeId, from, to, now, changes = null) {
    const local = changes ? { changed: 0 } : null;
    try {
      return await this.db.$transaction(
        async (tx) => {
          const companyId = await resolveEmployeeCompanyId(tx, employeeId);
          if (!companyId) {
            return 0;
          }
          await lockMonths(tx, companyId, monthsBetween(from, to), 'share');
          const employee = await lockEmployeeRow(tx, employeeId);
          if (!employee) {
            return 0;
          }
          // Read the clock after taking the lock so a waiting request cannot undo a newer result.
          return this.recalculateInTransaction(tx, employee, from, to, now || new Date(), local);
        },
        { timeout: 15000 }
      ).then((written) => {
        if (local && local.changed > 0) {
          changes.changed += local.changed;
          changes.companyId = changes.companyId || local.companyId;
        }
        return written;
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to calculate attendance');
    }
  }

  async findEmployeeIdsForCalculation({ from, to, employeeId, departmentId }) {
    try {
      const range = { gte: toDateOnly(from), lte: toDateOnly(to) };
      const employees = await this.db.employee.findMany({
        where: scopedWhere({
          ...(employeeId ? { id: employeeId } : {}),
          ...(departmentId ? { departmentId } : {}),
          dateOfJoining: { lte: range.lte },
          shiftAssignments: {
            some: {
              effectiveFrom: { lte: range.lte },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: range.gte } }],
            },
          },
          OR: [
            { isActive: true },
            { punches: { some: { shiftDate: range } } },
            { attendanceDays: { some: { date: range, isFinalized: false } } },
          ],
        }),
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      return employees.map((employee) => employee.id);
    } catch (error) {
      throw mapPrismaError(error, 'Failed to find employees for attendance');
    }
  }

  async findDueForFinalization({ now, take, where = {}, afterId }) {
    try {
      return await this.db.attendanceDay.findMany({
        where: {
          AND: [
            scopedWhere(where),
            { isFinalized: false, shiftEndsAt: { lte: now } },
            ...(afterId ? [{ id: { gt: afterId } }] : []),
          ],
        },
        select: { id: true, companyId: true, employeeId: true, date: true },
        orderBy: { id: 'asc' },
        take,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to find attendance to finalize');
    }
  }

  /** Recalculates the given days of one employee under a single row lock. */
  async finalizeEmployeeDays(employeeId, dates, now) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const dateKeys = dates.map((date) => (typeof date === 'string' ? date : formatDateOnly(date))).sort();
          const companyId = await resolveEmployeeCompanyId(tx, employeeId);
          if (!companyId) {
            return { finalized: 0, pending: 0 };
          }
          if (dateKeys.length > 0) {
            await lockMonths(tx, companyId, monthsBetween(dateKeys[0], dateKeys[dateKeys.length - 1]), 'share');
          }
          const employee = await lockEmployeeRow(tx, employeeId);
          if (!employee) {
            return { finalized: 0, pending: 0 };
          }
          const clock = now || new Date();
          const due = await tx.attendanceDay.findMany({
            where: {
              employeeId,
              date: { in: dates },
              isFinalized: false,
              shiftEndsAt: { lte: clock },
            },
            select: { id: true, date: true },
          });
          for (const row of due) {
            const date = formatDateOnly(row.date);
            await this.recalculateInTransaction(tx, employee, date, date, clock);
          }
          const pending = await tx.attendanceDay.count({
            where: { id: { in: due.map((row) => row.id) }, isFinalized: false, shiftEndsAt: { lte: clock } },
          });
          return { finalized: due.length - pending, pending };
        },
        { timeout: 30000 }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to finalize attendance');
    }
  }

  async findEmployee(where) {
    try {
      return await this.db.employee.findFirst({ where: scopedWhere(where), select: employeeSelect });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async findEmployeeCompanyId(employeeId) {
    try {
      const employee = await this.db.employee.findFirst({
        where: scopedWhere({ id: employeeId }),
        select: { companyId: true },
      });
      return employee?.companyId || null;
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee company');
    }
  }

  async departmentExists(id) {
    try {
      return Boolean(await this.db.department.findFirst({ where: scopedWhere({ id }), select: { id: true } }));
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department');
    }
  }

  /** Reads the day and its punches from one snapshot so the timeline matches the record. */
  async findDetailById(id, scope) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const record = await tx.attendanceDay.findFirst({ where: scopedWhere(scopeRecords({ id }, scope)), include: attendanceInclude });
          if (!record) {
            return null;
          }
          const punches = await tx.punch.findMany({
            where: { employeeId: record.employeeId, shiftDate: record.date, isIgnored: false },
            select: { id: true, punchedAt: true, method: true, source: true },
            orderBy: [{ punchedAt: 'asc' }, { id: 'asc' }],
          });
          return { record, punches };
        },
        { isolationLevel: 'RepeatableRead' }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch attendance details');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.attendanceDay.findMany({ where: scoped, skip, take, orderBy, include: attendanceInclude }),
        this.db.attendanceDay.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list attendance');
    }
  }

  async summarize({ employeeWhere, dateRange, skip, take }) {
    try {
      const where = scopedWhere({ ...employeeWhere, attendanceDays: { some: { date: dateRange } } });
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
        by: ['employeeId', 'status', 'isFinalized'],
        where: dayWhere,
        _count: { _all: true },
        _sum: { workedMinutes: true, lateMinutes: true, earlyLeaveMinutes: true },
      });
      const lateDays = await this.db.attendanceDay.groupBy({
        by: ['employeeId'],
        where: { ...dayWhere, isFinalized: true, lateMinutes: { gt: 0 } },
        _count: { _all: true },
      });
      const weeklyOffWorked = await this.db.attendanceDay.groupBy({
        by: ['employeeId'],
        where: { ...dayWhere, isFinalized: true, isWeeklyOff: true, punchCount: { gt: 0 } },
        _count: { _all: true },
      });

      const holidayWorked = await this.db.attendanceDay.groupBy({
        by: ['employeeId'],
        where: { ...dayWhere, isFinalized: true, status: 'HOLIDAY', punchCount: { gt: 0 } },
        _count: { _all: true },
      });

      return { employees, total, groups, lateDays, weeklyOffWorked, holidayWorked };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to summarize attendance');
    }
  }
}

module.exports = new AttendanceModel();
