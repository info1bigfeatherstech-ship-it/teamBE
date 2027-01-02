const { resolveTeamScope, scopeEmployees, scopeRecords } = require('../../../common/security/team-scope');
const attendanceModel = require('../models/attendance.model');
const attendanceConstants = require('../constants/attendance.constants');
const { daysInRange, monthRange, buildPunchTimeline } = require('../utils/attendance-calculator');
const { todayInCompany, toDateOnly, addDays } = require('../../shifts/utils/shift-time');
const { NotFoundError, ValidationError, ConflictError, ForbiddenError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const logger = require('../../../config/logger');
const { findClosedMonths } = require('../../months/utils/month-lock');
const { getCompanyId } = require('../../../common/tenant/context');
const { publish } = require('../../../common/events/domain-events');
const settingsService = require('../../settings/services/settings.service');

const {
  ATTENDANCE_STATUS,
  ATTENDANCE_STATUSES,
  MAX_CALCULATE_DAYS,
  MAX_QUERY_DAYS,
  FINALIZE_BATCH_SIZE,
  FINALIZE_MAX_PER_RUN,
  READ_FINALIZE_LIMIT,
} = attendanceConstants;

function fieldError(field, message) {
  return new ValidationError('Validation failed', { formErrors: [], fieldErrors: { [field]: [message] } });
}

function dateRange(from, to) {
  return { gte: toDateOnly(from), lte: toDateOnly(to) };
}

function resolveListRange({ from, to }) {
  if (from && to) {
    return { from, to };
  }
  if (from) {
    return { from, to: addDays(from, MAX_QUERY_DAYS - 1) };
  }
  if (to) {
    return { from: addDays(to, -(MAX_QUERY_DAYS - 1)), to };
  }
  return monthRange(todayInCompany().slice(0, 7));
}

function resolveSummaryRange({ month, from, to }) {
  if (from && to) {
    return { from, to };
  }
  return monthRange(month || todayInCompany().slice(0, 7));
}

function emptySummary(employee) {
  return {
    employee,
    counts: Object.fromEntries(ATTENDANCE_STATUSES.map((status) => [status, 0])),
    totalDays: 0,
    finalizedDays: 0,
    pendingDays: 0,
    presentDays: 0,
    lateDays: 0,
    weeklyOffWorkedDays: 0,
    holidayDays: 0,
    holidayWorkedDays: 0,
    leaveDays: 0,
    workedMinutes: 0,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
  };
}

function buildSummaries({ employees, groups, lateDays, weeklyOffWorked, holidayWorked = [] }, shortDayCredit = 0.75) {
  const byEmployee = new Map(employees.map((employee) => [employee.id, emptySummary(employee)]));

  for (const group of groups) {
    const summary = byEmployee.get(group.employeeId);
    summary.counts[group.status] += group._count._all;
    summary.totalDays += group._count._all;
    // A running shift is provisional, so time totals use only finished days.
    if (!group.isFinalized) {
      summary.pendingDays += group._count._all;
      continue;
    }
    summary.finalizedDays += group._count._all;
    summary.workedMinutes += group._sum.workedMinutes || 0;
    summary.lateMinutes += group._sum.lateMinutes || 0;
    summary.earlyLeaveMinutes += group._sum.earlyLeaveMinutes || 0;
  }
  for (const row of lateDays) {
    byEmployee.get(row.employeeId).lateDays = row._count._all;
  }
  for (const row of weeklyOffWorked) {
    byEmployee.get(row.employeeId).weeklyOffWorkedDays = row._count._all;
  }

  for (const row of holidayWorked) {
    byEmployee.get(row.employeeId).holidayWorkedDays = row._count._all;
  }

  return [...byEmployee.values()].map((summary) => ({
    ...summary,
    presentDays:
      summary.counts[ATTENDANCE_STATUS.PRESENT] +
      summary.counts[ATTENDANCE_STATUS.HALF_DAY] * 0.5 +
      summary.counts[ATTENDANCE_STATUS.SHORT_DAY] * shortDayCredit,
    leaveDays: summary.counts[ATTENDANCE_STATUS.LEAVE],
    holidayDays: summary.counts[ATTENDANCE_STATUS.HOLIDAY],
  }));
}

/** One company-wide event for a bulk recalculation that altered stored attendance. */
async function publishBulkChange(companyId, actorUserId, data) {
  if (!companyId) {
    return;
  }
  await publish({ type: 'attendance.changed', companyId, entityId: null, employeeId: null, actorUserId: actorUserId || null, data });
}

class AttendanceService {
  async getStatus() {
    return attendanceModel.getStatus(attendanceConstants.MODULE_NAME);
  }

  async calculate({ from, to = from, employeeId, departmentId, skipClosedMonths = false }, now, actor = null) {
    if (from > to) {
      throw fieldError('from', 'from cannot be after to');
    }
    if (to > todayInCompany(now || new Date())) {
      throw fieldError('to', 'Attendance cannot be calculated for a future date');
    }
    if (daysInRange(from, to) > MAX_CALCULATE_DAYS) {
      throw fieldError('to', `Date range cannot be more than ${MAX_CALCULATE_DAYS} days`);
    }
    if (employeeId && !(await attendanceModel.findEmployee({ id: employeeId }))) {
      throw new NotFoundError('Employee not found');
    }
    if (departmentId && !(await attendanceModel.departmentExists(departmentId))) {
      throw new NotFoundError('Department not found');
    }
    if (!skipClosedMonths) {
      const companyId = getCompanyId() || (employeeId ? await attendanceModel.findEmployeeCompanyId(employeeId) : null);
      if (!companyId) {
        throw new ForbiddenError('Company context is required');
      }
      const closed = await findClosedMonths(companyId, from, to);
      if (closed.length > 0) {
        throw new ConflictError(`Month ${closed.join(', ')} is closed`, { months: closed });
      }
    }

    const employeeIds = await attendanceModel.findEmployeeIdsForCalculation({
      from,
      to,
      employeeId,
      departmentId,
    });

    if (employeeId && employeeIds.length === 0) {
      throw new ConflictError('Employee has no shift assignment in this date range');
    }

    let recordsCalculated = 0;
    const changes = { changed: 0, companyId: getCompanyId() };
    const failedEmployeeIds = [];

    for (const id of employeeIds) {
      try {
        recordsCalculated += await attendanceModel.recalculateEmployee(id, from, to, now, changes);
      } catch (error) {
        if (employeeId) {
          throw error;
        }
        failedEmployeeIds.push(id);
        logger.error('Attendance calculation failed for employee', {
          employeeId: id,
          from,
          to,
          reason: error.message,
        });
      }
    }

    if (changes.changed > 0) {
      await publishBulkChange(changes.companyId, actor?.id, {
        from,
        to,
        reason: 'RECALCULATION',
        recordsChanged: changes.changed,
      });
    }

    return {
      from,
      to,
      employeesProcessed: employeeIds.length - failedEmployeeIds.length,
      recordsCalculated,
      failedEmployeeIds,
    };
  }

  /** Closes attendance days whose shift has ended since they were last calculated. */
  async finalizeEndedShifts({ now, where = {}, limit = FINALIZE_MAX_PER_RUN } = {}) {
    const clock = now || new Date();
    let finalized = 0;
    let failed = 0;
    let seen = 0;
    let afterId;
    const changedByCompany = new Map();

    try {
      while (seen < limit) {
        const take = Math.min(FINALIZE_BATCH_SIZE, limit - seen);
        const due = await attendanceModel.findDueForFinalization({ now: clock, take, where, afterId });
        if (due.length === 0) {
          break;
        }
        seen += due.length;
        afterId = due[due.length - 1].id;

        const byEmployee = new Map();
        const companyOf = new Map();
        for (const row of due) {
          if (!byEmployee.has(row.employeeId)) {
            byEmployee.set(row.employeeId, []);
          }
          byEmployee.get(row.employeeId).push(row.date);
          companyOf.set(row.employeeId, row.companyId || getCompanyId());
        }

        for (const [employeeId, dates] of byEmployee) {
          try {
            const result = await attendanceModel.finalizeEmployeeDays(employeeId, dates, now);
            finalized += result.finalized;
            const companyId = companyOf.get(employeeId);
            if (result.finalized > 0 && companyId) {
              changedByCompany.set(companyId, (changedByCompany.get(companyId) || 0) + result.finalized);
            }
            if (result.pending > 0) {
              failed += result.pending;
              logger.warn('Attendance days could not be finalized', { employeeId, pending: result.pending });
            }
          } catch (error) {
            failed += dates.length;
            logger.error('Attendance finalization failed', {
              employeeId,
              days: dates.length,
              reason: error.message,
            });
          }
        }

        if (due.length < take) {
          break;
        }
      }
    } finally {
      for (const [companyId, recordsChanged] of changedByCompany) {
        await publishBulkChange(companyId, null, { reason: 'FINALIZATION', recordsChanged });
      }
    }
    return { finalized, failed };
  }

  /** Brings ended shifts up to date before a read. A failure here does not block the read. */
  async refreshEndedShifts(where) {
    try {
      await this.finalizeEndedShifts({ where, limit: READ_FINALIZE_LIMIT });
    } catch (error) {
      logger.error('Attendance refresh before read failed', { reason: error.message });
    }
  }

  async loadDetail(id, ownerId, scope) {
    let detail = await attendanceModel.findDetailById(id, scope);
    // Another employee's record is reported as missing so ids cannot be probed.
    if (!detail || (ownerId && detail.record.employeeId !== ownerId)) {
      throw new NotFoundError('Attendance record not found');
    }
    if (!detail.record.isFinalized && detail.record.shiftEndsAt <= new Date()) {
      await this.refreshEndedShifts({ id });
      detail = await attendanceModel.findDetailById(id, scope);
      if (!detail) {
        throw new NotFoundError('Attendance record not found');
      }
    }
    const { record, punches } = detail;
    const policy = await settingsService.getAttendancePolicy(record.companyId || getCompanyId());
    return {
      ...record,
      punchTimeline: buildPunchTimeline(punches, { isFinalized: record.isFinalized, policy }),
    };
  }

  async getById(id, actor) {
    return this.loadDetail(id, null, await resolveTeamScope(actor));
  }

  async listVisible(query, actor) {
    return this.list(query, await resolveTeamScope(actor));
  }

  async summaryVisible(query, actor) {
    return this.summary(query, await resolveTeamScope(actor));
  }

  async list(query = {}, scope) {
    const pagination = getPagination(query);
    const range = resolveListRange(query);
    const filters = { date: dateRange(range.from, range.to) };

    if (query.employeeId) {
      filters.employeeId = query.employeeId;
    }
    if (query.departmentId) {
      filters.employee = { departmentId: query.departmentId };
    }
    await this.refreshEndedShifts(scopeRecords({ ...filters }, scope));
    if (query.status) {
      filters.status = query.status;
    }
    const where = scopeRecords(filters, scope);

    const { items, total } = await attendanceModel.findMany({
      where,
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'date']: query.sortOrder || 'desc' }, { id: 'asc' }],
    });

    return {
      items,
      meta: {
        ...getPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total }),
        ...range,
      },
    };
  }

  async summary(query = {}, scope) {
    const pagination = getPagination(query);
    const range = resolveSummaryRange(query);
    const employeeWhere = scopeEmployees({
      ...(query.employeeId ? { id: query.employeeId } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    }, scope);

    await this.refreshEndedShifts(scopeRecords({
      date: dateRange(range.from, range.to),
      ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      ...(query.departmentId ? { employee: { departmentId: query.departmentId } } : {}),
    }, scope));
    const result = await attendanceModel.summarize({
      employeeWhere,
      dateRange: dateRange(range.from, range.to),
      skip: pagination.skip,
      take: pagination.take,
    });

    const policy = await settingsService.getAttendancePolicy(getCompanyId());
    return {
      items: buildSummaries(result, policy.shortDayCredit),
      meta: {
        ...getPaginationMeta({ page: pagination.page, pageSize: pagination.pageSize, total: result.total }),
        ...range,
      },
    };
  }

  async getOwnEmployee(user) {
    const employee = await attendanceModel.findEmployee({ userId: user.id });
    if (!employee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    return employee;
  }

  async listOwn(user, query = {}) {
    const employee = await this.getOwnEmployee(user);
    return this.list({ ...query, employeeId: employee.id, departmentId: undefined });
  }

  async getOwnById(user, id) {
    const employee = await this.getOwnEmployee(user);
    return this.loadDetail(id, employee.id);
  }

  async summaryOwn(user, query = {}) {
    const employee = await this.getOwnEmployee(user);
    const range = resolveSummaryRange(query);
    await this.refreshEndedShifts({ employeeId: employee.id, date: dateRange(range.from, range.to) });
    const result = await attendanceModel.summarize({
      employeeWhere: { id: employee.id },
      dateRange: dateRange(range.from, range.to),
      skip: 0,
      take: 1,
    });
    const policy = await settingsService.getAttendancePolicy(getCompanyId());
    const [summary] = buildSummaries(result, policy.shortDayCredit);
    return { ...range, ...(summary || emptySummary(employee)) };
  }
}

module.exports = new AttendanceService();
