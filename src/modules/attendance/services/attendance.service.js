const attendanceModel = require('../models/attendance.model');
const attendanceConstants = require('../constants/attendance.constants');
const { daysInRange, monthRange } = require('../utils/attendance-calculator');
const { todayInCompany, toDateOnly, addDays } = require('../../shifts/utils/shift-time');
const { NotFoundError, ValidationError, ConflictError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const logger = require('../../../config/logger');

const { ATTENDANCE_STATUS, ATTENDANCE_STATUSES, MAX_CALCULATE_DAYS, MAX_QUERY_DAYS } = attendanceConstants;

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
    presentDays: 0,
    lateDays: 0,
    weeklyOffWorkedDays: 0,
    workedMinutes: 0,
    lateMinutes: 0,
    earlyLeaveMinutes: 0,
  };
}

function buildSummaries({ employees, groups, lateDays, weeklyOffWorked }) {
  const byEmployee = new Map(employees.map((employee) => [employee.id, emptySummary(employee)]));

  for (const group of groups) {
    const summary = byEmployee.get(group.employeeId);
    summary.counts[group.status] = group._count._all;
    summary.totalDays += group._count._all;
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

  return [...byEmployee.values()].map((summary) => ({
    ...summary,
    presentDays:
      summary.counts[ATTENDANCE_STATUS.PRESENT] + summary.counts[ATTENDANCE_STATUS.HALF_DAY] * 0.5,
  }));
}

class AttendanceService {
  async getStatus() {
    return attendanceModel.getStatus(attendanceConstants.MODULE_NAME);
  }

  async calculate({ from, to = from, employeeId, departmentId }, now = new Date()) {
    if (from > to) {
      throw fieldError('from', 'from cannot be after to');
    }
    if (to > todayInCompany(now)) {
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
    const failedEmployeeIds = [];

    for (const id of employeeIds) {
      try {
        recordsCalculated += await attendanceModel.recalculateEmployee(id, from, to, now);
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

    return {
      from,
      to,
      employeesProcessed: employeeIds.length - failedEmployeeIds.length,
      recordsCalculated,
      failedEmployeeIds,
    };
  }

  async getById(id) {
    const record = await attendanceModel.findById(id);
    if (!record) {
      throw new NotFoundError('Attendance record not found');
    }
    return record;
  }

  async list(query = {}) {
    const pagination = getPagination(query);
    const range = resolveListRange(query);
    const where = { date: dateRange(range.from, range.to) };

    if (query.employeeId) {
      where.employeeId = query.employeeId;
    }
    if (query.departmentId) {
      where.employee = { departmentId: query.departmentId };
    }
    if (query.status) {
      where.status = query.status;
    }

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

  async summary(query = {}) {
    const pagination = getPagination(query);
    const range = resolveSummaryRange(query);
    const employeeWhere = {
      ...(query.employeeId ? { id: query.employeeId } : {}),
      ...(query.departmentId ? { departmentId: query.departmentId } : {}),
    };

    const result = await attendanceModel.summarize({
      employeeWhere,
      dateRange: dateRange(range.from, range.to),
      skip: pagination.skip,
      take: pagination.take,
    });

    return {
      items: buildSummaries(result),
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

  async summaryOwn(user, query = {}) {
    const employee = await this.getOwnEmployee(user);
    const range = resolveSummaryRange(query);
    const result = await attendanceModel.summarize({
      employeeWhere: { id: employee.id },
      dateRange: dateRange(range.from, range.to),
      skip: 0,
      take: 1,
    });
    const [summary] = buildSummaries(result);
    return { ...range, ...(summary || emptySummary(employee)) };
  }
}

module.exports = new AttendanceService();
