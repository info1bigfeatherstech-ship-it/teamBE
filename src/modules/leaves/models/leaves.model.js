const { scopeEmployees, scopeRecords } = require('../../../common/security/team-scope');
const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { ConflictError } = require('../../../common/errors/AppError');
const { toDateOnly, formatDateOnly, todayInCompany } = require('../../shifts/utils/shift-time');
const { countLeaveDays, halfDaysConflict } = require('../utils/leave-days');
const attendanceModel = require('../../attendance/models/attendance.model');
const { assertMonthsOpen } = require('../../months/utils/month-lock');
const { scopedWhere, withCompanyId, requireCompanyId } = require('../../../common/tenant/context');

const employeeSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  isActive: true,
  reportingManagerId: true,
  userId: true,
  dateOfJoining: true,
  companyId: true,
  department: { select: { id: true, name: true, code: true } },
};

const requestInclude = {
  employee: { select: employeeSelect },
  leaveType: {
    select: {
      id: true,
      name: true,
      code: true,
      isPaid: true,
      allowHalfDay: true,
      allowShortLeave: true,
      allowHourlyLeave: true,
      isActive: true,
    },
  },
  createdBy: { select: { id: true, email: true, firstName: true, lastName: true } },
  decidedBy: { select: { id: true, email: true, firstName: true, lastName: true } },
  cancelledBy: { select: { id: true, email: true, firstName: true, lastName: true } },
};

function amount(value) {
  return Number(value);
}

class LeavesModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  async lockEmployee(tx, employeeId) {
    const companyId = requireCompanyId();
    const [row] = await tx.$queryRaw`
      SELECT id, company_id AS "companyId", is_active AS "isActive", date_of_joining AS "dateOfJoining",
             reporting_manager_id AS "reportingManagerId", user_id AS "userId"
      FROM employees WHERE id = ${employeeId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
    `;
    return row || null;
  }

  async findTypeById(id) {
    try {
      return await this.db.leaveType.findFirst({ where: scopedWhere({ id }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch leave type');
    }
  }

  async findTypeByCode(code) {
    try {
      return await this.db.leaveType.findFirst({ where: scopedWhere({ code }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch leave type by code');
    }
  }

  async findTypeByName(name) {
    try {
      return await this.db.leaveType.findFirst({
        where: scopedWhere({ name: { equals: name, mode: 'insensitive' } }),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch leave type by name');
    }
  }

  async createType(data) {
    try {
      return await this.db.leaveType.create({ data: withCompanyId(data) });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new ConflictError('Leave type name or code already exists');
      }
      throw mapPrismaError(error, 'Failed to create leave type');
    }
  }

  async updateType(id, data) {
    try {
      const existing = await this.findTypeById(id);
      if (!existing) {
        return null;
      }
      return await this.db.leaveType.update({ where: { id }, data });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new ConflictError('Leave type name or code already exists');
      }
      throw mapPrismaError(error, 'Failed to update leave type');
    }
  }

  async findTypes({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.leaveType.findMany({ where: scoped, skip, take, orderBy }),
        this.db.leaveType.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list leave types');
    }
  }

  async findEmployee(where, scope) {
    try {
      return await this.db.employee.findFirst({ where: scopedWhere(scopeEmployees(where, scope)), select: employeeSelect });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async findBalances(employeeId, year) {
    try {
      return await this.db.leaveBalance.findMany({
        where: scopedWhere({ employeeId, year }),
        include: { leaveType: { select: { id: true, name: true, code: true, isPaid: true, isActive: true } } },
        orderBy: { leaveType: { code: 'asc' } },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch leave balances');
    }
  }

  async countTypeUsage(leaveTypeId) {
    try {
      const [requests, balances] = await this.db.$transaction([
        this.db.leaveRequest.count({ where: scopedWhere({ leaveTypeId }) }),
        this.db.leaveBalance.count({ where: scopedWhere({ leaveTypeId }) }),
      ]);
      return { requests, balances };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to check leave type usage');
    }
  }

  async countPendingRequests(leaveTypeId) {
    try {
      return await this.db.leaveRequest.count({ where: scopedWhere({ leaveTypeId, status: 'PENDING' }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to check pending leave requests');
    }
  }

  async upsertBalance({ employeeId, leaveTypeId, year, allocated }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const locked = await this.lockEmployee(tx, employeeId);
        if (!locked) {
          return { status: 'employee_missing' };
        }
        const [existing] = await tx.$queryRaw`
          SELECT id, used, pending FROM leave_balances
          WHERE employee_id = ${employeeId}::uuid
            AND leave_type_id = ${leaveTypeId}::uuid
            AND year = ${year}
          FOR UPDATE
        `;
        if (existing && amount(allocated) < amount(existing.used) + amount(existing.pending)) {
          return { status: 'below_used' };
        }
        const balance = await tx.leaveBalance.upsert({
          where: { employeeId_leaveTypeId_year: { employeeId, leaveTypeId, year } },
          create: { companyId: requireCompanyId(), employeeId, leaveTypeId, year, allocated },
          update: { allocated },
          include: { leaveType: { select: { id: true, name: true, code: true, isPaid: true, isActive: true } } },
        });
        return { status: 'ok', balance };
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to save leave balance');
    }
  }

  async createRequest({ employee, leaveType, fromDate, toDate, dayPart, hours, reason, actorId, leavePolicy }) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          await assertMonthsOpen(tx, requireCompanyId(), fromDate, toDate);
          const locked = await this.lockEmployee(tx, employee.id);
          if (!locked) {
            return { status: 'employee_missing' };
          }
          if (!locked.isActive) {
            return { status: 'employee_inactive' };
          }
          if (fromDate < formatDateOnly(locked.dateOfJoining)) {
            return { status: 'before_joining' };
          }

          const assignments = await tx.employeeShiftAssignment.findMany({
            where: {
              employeeId: employee.id,
              effectiveFrom: { lte: toDateOnly(toDate) },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDateOnly(fromDate) } }],
            },
            include: { shift: true },
          });
          const holidays = await tx.holiday.findMany({
            where: { companyId: requireCompanyId(), date: { gte: toDateOnly(fromDate), lte: toDateOnly(toDate) } },
            select: { date: true },
          });
          const counted = countLeaveDays({
            holidays: holidays.map((holiday) => formatDateOnly(holiday.date)),
            from: fromDate,
            to: toDate,
            dayPart,
            hours,
            assignments,
            policy: leavePolicy,
          });
          if (counted.status !== 'ok') {
            return counted;
          }
          if (fromDate.slice(0, 4) !== toDate.slice(0, 4)) {
            return { status: 'cross_year' };
          }

          const overlapping = await tx.leaveRequest.findMany({
            where: {
              employeeId: employee.id,
              status: { in: ['PENDING', 'APPROVED'] },
              fromDate: { lte: toDateOnly(toDate) },
              toDate: { gte: toDateOnly(fromDate) },
            },
            select: { fromDate: true, toDate: true, dayPart: true },
          });
          const clash = overlapping.some((row) =>
            halfDaysConflict(
              { fromDate, toDate, dayPart },
              {
                fromDate: formatDateOnly(row.fromDate),
                toDate: formatDateOnly(row.toDate),
                dayPart: row.dayPart,
              }
            )
          );
          if (clash) {
            return { status: 'overlap' };
          }

          if (leaveType.isPaid) {
            for (const [year, days] of Object.entries(counted.byYear)) {
              const [balance] = await tx.$queryRaw`
                SELECT id, allocated, used, pending FROM leave_balances
                WHERE employee_id = ${employee.id}::uuid
                  AND leave_type_id = ${leaveType.id}::uuid
                  AND year = ${Number(year)}
                FOR UPDATE
              `;
              const available = balance
                ? amount(balance.allocated) - amount(balance.used) - amount(balance.pending)
                : 0;
              if (available < days) {
                return { status: 'insufficient_balance', year: Number(year), available };
              }
              await tx.leaveBalance.update({
                where: { id: balance.id },
                data: { pending: amount(balance.pending) + days },
              });
            }
          }

          const request = await tx.leaveRequest.create({
            data: {
              companyId: requireCompanyId(),
              employeeId: employee.id,
              leaveTypeId: leaveType.id,
              fromDate: toDateOnly(fromDate),
              toDate: toDateOnly(toDate),
              dayPart,
              hours: dayPart === 'HOURLY' ? hours : null,
              days: counted.days,
              chargedDates: counted.chargedDates.map(toDateOnly),
              reason,
              createdByUserId: actorId,
            },
            include: requestInclude,
          });
          return { status: 'ok', request };
        },
        { timeout: 15000 }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to create leave request');
    }
  }

  async decideRequest({ id, approve, note, actorId, authorize }) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const current = await tx.leaveRequest.findFirst({
            where: { id, companyId: requireCompanyId() },
            include: { leaveType: true, employee: { select: employeeSelect } },
          });
          if (!current) {
            return { status: 'missing' };
          }
          await assertMonthsOpen(tx, requireCompanyId(), formatDateOnly(current.fromDate), formatDateOnly(current.toDate));
          const employee = await this.lockEmployee(tx, current.employeeId);
          if (!employee) {
            return { status: 'missing' };
          }
          // The reporting manager may have changed since the check before this transaction.
          if (authorize) {
            authorize(employee);
          }
          const [locked] = await tx.$queryRaw`
            SELECT id, status, days FROM leave_requests WHERE id = ${id}::uuid FOR UPDATE
          `;
          if (!locked || locked.status !== 'PENDING') {
            return { status: 'not_pending' };
          }

          // A holiday change can adjust days while this request waits for the lock.
          const days = amount(locked.days);
          const year = Number(formatDateOnly(current.fromDate).slice(0, 4));
          if (current.leaveType.isPaid) {
            const [balance] = await tx.$queryRaw`
              SELECT id, used, pending FROM leave_balances
              WHERE employee_id = ${current.employeeId}::uuid
                AND leave_type_id = ${current.leaveTypeId}::uuid
                AND year = ${year}
              FOR UPDATE
            `;
            if (!balance || amount(balance.pending) < days) {
              return { status: 'balance_mismatch' };
            }
            await tx.leaveBalance.update({
              where: { id: balance.id },
              data: approve
                ? { pending: amount(balance.pending) - days, used: amount(balance.used) + days }
                : { pending: amount(balance.pending) - days },
            });
          }

          const request = await tx.leaveRequest.update({
            where: { id },
            data: {
              status: approve ? 'APPROVED' : 'REJECTED',
              decisionNote: note || null,
              decidedByUserId: actorId,
              decidedAt: new Date(),
            },
            include: requestInclude,
          });

          if (approve) {
            await this.recalculateLeaveDays(tx, current);
          }
          return { status: 'ok', request };
        },
        { timeout: 15000 }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to decide leave request');
    }
  }

  async cancelRequest({ id, actorId }) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const current = await tx.leaveRequest.findFirst({
            where: { id, companyId: requireCompanyId() },
            include: { leaveType: true },
          });
          if (!current) {
            return { status: 'missing' };
          }
          await assertMonthsOpen(tx, requireCompanyId(), formatDateOnly(current.fromDate), formatDateOnly(current.toDate));
          await this.lockEmployee(tx, current.employeeId);
          const [locked] = await tx.$queryRaw`
            SELECT id, status, days FROM leave_requests WHERE id = ${id}::uuid FOR UPDATE
          `;
          if (!locked || !['PENDING', 'APPROVED'].includes(locked.status)) {
            return { status: 'not_cancellable' };
          }

          const days = amount(locked.days);
          const year = Number(formatDateOnly(current.fromDate).slice(0, 4));
          if (current.leaveType.isPaid) {
            const [balance] = await tx.$queryRaw`
              SELECT id, used, pending FROM leave_balances
              WHERE employee_id = ${current.employeeId}::uuid
                AND leave_type_id = ${current.leaveTypeId}::uuid
                AND year = ${year}
              FOR UPDATE
            `;
            if (!balance) {
              return { status: 'balance_mismatch' };
            }
            const field = locked.status === 'PENDING' ? 'pending' : 'used';
            if (amount(balance[field]) < days) {
              return { status: 'balance_mismatch' };
            }
            await tx.leaveBalance.update({
              where: { id: balance.id },
              data: { [field]: amount(balance[field]) - days },
            });
          }

          const request = await tx.leaveRequest.update({
            where: { id },
            data: {
              status: 'CANCELLED',
              cancelledByUserId: actorId,
              cancelledAt: new Date(),
            },
            include: requestInclude,
          });

          if (locked.status === 'APPROVED') {
            await this.recalculateLeaveDays(tx, current);
          }
          return { status: 'ok', request, previousStatus: locked.status };
        },
        { timeout: 15000 }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to cancel leave request');
    }
  }

  async recalculateLeaveDays(tx, request) {
    const today = todayInCompany();
    const from = formatDateOnly(request.fromDate);
    const to = formatDateOnly(request.toDate);
    if (from > today) {
      return;
    }
    const employee = await tx.employee.findFirst({
      where: { id: request.employeeId, companyId: request.companyId || requireCompanyId() },
      select: { id: true, companyId: true, isActive: true, dateOfJoining: true },
    });
    await attendanceModel.recalculateInTransaction(tx, employee, from, to < today ? to : today);
  }

  async findRequestById(id, scope) {
    try {
      return await this.db.leaveRequest.findFirst({ where: scopedWhere(scopeRecords({ id }, scope)), include: requestInclude });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch leave request');
    }
  }

  async findRequests({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.leaveRequest.findMany({ where: scoped, skip, take, orderBy, include: requestInclude }),
        this.db.leaveRequest.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list leave requests');
    }
  }
}

module.exports = new LeavesModel();
