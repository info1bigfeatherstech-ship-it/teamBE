const { getRequiredPrisma } = require('../../../config/database');
const logger = require('../../../config/logger');
const { AppError, ConflictError, NotFoundError } = require('../../../common/errors/AppError');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');
const { requireCompanyId } = require('../../../common/tenant/context');
const { toDateOnly, formatDateOnly, addDays } = require('../../shifts/utils/shift-time');
const { lockMonths, monthsBetween, monthOf } = require('../../months/utils/month-lock');
const { adjustLeaveForHoliday, chargedDatesOf, roundDays } = require('../../leaves/utils/leave-days');
const { MAX_REQUEST_DAYS } = require('../../leaves/constants/leaves.constants');
const attendanceModel = require('../../attendance/models/attendance.model');
const {
  WRITE_TIMEOUT_MS,
  WRITE_MAX_WAIT_MS,
  WRITE_ATTEMPTS,
  BLOCKER_SAMPLE_LIMIT,
} = require('../constants/holidays.constants');

const personSelect = { id: true, firstName: true, lastName: true };
const holidayInclude = {
  createdBy: { select: personSelect },
  updatedBy: { select: personSelect },
};

function isRetryable(error) {
  const code = error?.code || error?.meta?.code;
  const cause = error?.meta?.driverAdapterError?.cause;
  return (
    ['P2034', '40P01', '40001'].includes(code) ||
    ['40P01', '40001'].includes(cause?.originalCode) ||
    cause?.kind === 'TransactionWriteConflict' ||
    /deadlock detected|could not serialize/i.test(error?.message || '')
  );
}

function emptyImpact() {
  return { attendanceDaysUpdated: 0, leaveRequestsAdjusted: 0, leaveRequestsCancelled: 0, leaveChanges: [] };
}

function leaveRef(request) {
  return {
    leaveRequestId: request.id,
    employeeId: request.employeeId,
    employeeCode: request.employee.employeeCode,
    employeeName: `${request.employee.firstName} ${request.employee.lastName}`.trim(),
    leaveTypeCode: request.leaveType.code,
    from: formatDateOnly(request.fromDate),
    to: formatDateOnly(request.toDate),
  };
}

/**
 * Locks the months of the changed dates exclusively and, in the same sorted
 * order, shares the lock on every month an overlapping leave can reach.
 */
async function lockAffectedMonths(tx, companyId, dates, includeLeaveSpan) {
  const own = new Set(dates.map(monthOf));
  const all = new Set(own);
  if (includeLeaveSpan) {
    for (const date of dates) {
      const span = MAX_REQUEST_DAYS - 1;
      monthsBetween(addDays(date, -span), addDays(date, span)).forEach((month) => all.add(month));
    }
  }
  const status = new Map();
  for (const month of [...all].sort()) {
    const [row] = await lockMonths(tx, companyId, [month], own.has(month) ? 'update' : 'share');
    status.set(month, row.status);
  }
  const closed = [...own].filter((month) => status.get(month) === 'CLOSED').sort();
  if (closed.length > 0) {
    throw new ConflictError(`Month ${closed.join(', ')} is closed. Reopen it to change its holidays`, { months: closed });
  }
  return status;
}

async function assertDateFree(tx, companyId, date, ownId) {
  const taken = await tx.holiday.findFirst({
    where: { companyId, date: toDateOnly(date), ...(ownId ? { id: { not: ownId } } : {}) },
    select: { id: true, name: true },
  });
  if (taken) {
    throw new ConflictError(`${date} is already a holiday: ${taken.name}`, { holidayId: taken.id, date });
  }
}

class HolidaysModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  async findMany(from, to) {
    try {
      return await this.db.holiday.findMany({
        where: { companyId: requireCompanyId(), date: { gte: toDateOnly(from), lte: toDateOnly(to) } },
        include: holidayInclude,
        orderBy: { date: 'asc' },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list holidays');
    }
  }

  async findById(id) {
    try {
      return await this.db.holiday.findFirst({ where: { id, companyId: requireCompanyId() }, include: holidayInclude });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch holiday');
    }
  }

  /** Runs one holiday change at a time per company and retries lock conflicts. */
  async write(action, work) {
    const companyId = requireCompanyId();
    for (let attempt = 1; ; attempt += 1) {
      try {
        return await this.db.$transaction(
          async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`holidays:${companyId}`}, 0))`;
            return work(tx, companyId);
          },
          { timeout: WRITE_TIMEOUT_MS, maxWait: WRITE_MAX_WAIT_MS }
        );
      } catch (error) {
        if (error instanceof AppError) {
          throw error;
        }
        if (error?.code === 'P2002') {
          throw new ConflictError('A holiday already exists on this date');
        }
        const retryable = isRetryable(error);
        if (retryable && attempt < WRITE_ATTEMPTS) {
          logger.warn('Holiday change hit a lock conflict and will retry', { action, companyId, attempt });
          await new Promise((resolve) => setTimeout(resolve, 100 * attempt + Math.floor(Math.random() * 100)));
          continue;
        }
        logger.error('Holiday change failed', { action, companyId, code: error?.code, reason: error?.message });
        if (retryable || error?.code === 'P2028') {
          throw new AppError(
            'Attendance or leave is being updated right now. Nothing was changed, please try again',
            HTTP_STATUS.SERVICE_UNAVAILABLE,
            null,
            'SERVICE_UNAVAILABLE'
          );
        }
        throw mapPrismaError(error, `Failed to ${action} holiday`);
      }
    }
  }

  async requireHoliday(tx, companyId, id) {
    const holiday = await tx.holiday.findFirst({ where: { id, companyId }, include: holidayInclude });
    if (!holiday) {
      throw new NotFoundError('Holiday not found');
    }
    return holiday;
  }

  create({ date, name, description, actorId, policy }) {
    return this.write('create', async (tx, companyId) => {
      const months = await lockAffectedMonths(tx, companyId, [date], true);
      await assertDateFree(tx, companyId, date);
      const holiday = await tx.holiday.create({
        data: { companyId, date: toDateOnly(date), name, description: description || null, createdByUserId: actorId },
        include: holidayInclude,
      });
      const impact = await this.applyChange(tx, { companyId, months, addedDate: date, name, actorId, policy });
      return { holiday, impact };
    });
  }

  update(id, { date, name, description, actorId, policy }) {
    return this.write('update', async (tx, companyId) => {
      const current = await this.requireHoliday(tx, companyId, id);
      const oldDate = formatDateOnly(current.date);
      const moved = date !== undefined && date !== oldDate;
      const months = await lockAffectedMonths(tx, companyId, moved ? [oldDate, date] : [oldDate], moved);
      if (moved) {
        await assertDateFree(tx, companyId, date, id);
      }
      const holiday = await tx.holiday.update({
        where: { id },
        data: {
          ...(moved ? { date: toDateOnly(date) } : {}),
          ...(name !== undefined ? { name } : {}),
          ...(description !== undefined ? { description } : {}),
          updatedByUserId: actorId,
        },
        include: holidayInclude,
      });
      const impact = moved
        ? await this.applyChange(tx, {
            companyId,
            months,
            addedDate: date,
            removedDate: oldDate,
            removedId: id,
            name: holiday.name,
            actorId,
            policy,
          })
        : emptyImpact();
      return { holiday, impact };
    });
  }

  remove(id, { actorId, policy }) {
    return this.write('delete', async (tx, companyId) => {
      const current = await this.requireHoliday(tx, companyId, id);
      const date = formatDateOnly(current.date);
      const months = await lockAffectedMonths(tx, companyId, [date], true);
      const impact = await this.applyChange(tx, {
        companyId,
        months,
        removedDate: date,
        removedId: id,
        deleting: true,
        name: current.name,
        actorId,
        policy,
      });
      return { holiday: current, impact };
    });
  }

  /** Brings leave and attendance in line with a holiday change, inside the same transaction. */
  async applyChange(tx, { companyId, months, addedDate, removedDate, removedId, deleting, name, actorId, policy }) {
    const dates = [addedDate, removedDate].filter(Boolean);
    const days = dates.map(toDateOnly);
    const leaveWhere = {
      companyId,
      status: { in: ['PENDING', 'APPROVED'] },
      OR: days.map((day) => ({ fromDate: { lte: day }, toDate: { gte: day } })),
    };

    const [leaveOwners, dayOwners] = await Promise.all([
      tx.leaveRequest.findMany({ where: leaveWhere, select: { employeeId: true }, distinct: ['employeeId'] }),
      tx.attendanceDay.findMany({ where: { companyId, date: { in: days } }, select: { employeeId: true, date: true } }),
    ]);
    const ids = [...new Set([...leaveOwners, ...dayOwners].map((row) => row.employeeId))].sort();
    const impact = emptyImpact();
    if (ids.length === 0) {
      if (deleting) {
        await tx.holiday.delete({ where: { id: removedId } });
      }
      return impact;
    }

    const employees = await tx.$queryRaw`
      SELECT id, company_id AS "companyId", is_active AS "isActive", date_of_joining AS "dateOfJoining"
      FROM employees
      WHERE company_id = ${companyId}::uuid AND id = ANY(${ids}::uuid[])
      ORDER BY id
      FOR UPDATE
    `;

    if (leaveOwners.length > 0) {
      await this.adjustLeaves(tx, { companyId, months, leaveWhere, addedDate, removedDate, name, actorId, impact });
    }

    if (deleting) {
      // Hide the holiday from recalculation before its row is removed.
      await tx.attendanceDay.updateMany({ where: { companyId, holidayId: removedId }, data: { holidayId: null } });
      await tx.holiday.delete({ where: { id: removedId } });
    }

    const now = new Date();
    for (const date of dates) {
      const owners = new Set(dayOwners.filter((row) => formatDateOnly(row.date) === date).map((row) => row.employeeId));
      impact.attendanceDaysUpdated += await attendanceModel.recalculateExistingDay(
        tx,
        companyId,
        date,
        employees.filter((employee) => owners.has(employee.id)),
        policy,
        now
      );
    }

    if (removedId && !deleting) {
      // Rows that can no longer be recalculated must not point at a holiday on another date.
      await tx.attendanceDay.updateMany({
        where: { companyId, holidayId: removedId, date: toDateOnly(removedDate) },
        data: { holidayId: null },
      });
    }
    return impact;
  }

  async adjustLeaves(tx, { companyId, months, leaveWhere, addedDate, removedDate, name, actorId, impact }) {
    const requests = await tx.leaveRequest.findMany({
      where: leaveWhere,
      include: {
        leaveType: { select: { code: true, isPaid: true } },
        employee: { select: { employeeCode: true, firstName: true, lastName: true } },
      },
      orderBy: [{ employeeId: 'asc' }, { fromDate: 'asc' }, { id: 'asc' }],
    });
    if (requests.length === 0) {
      return;
    }

    const earliest = new Date(Math.min(...requests.map((request) => request.fromDate.getTime())));
    const latest = new Date(Math.max(...requests.map((request) => request.toDate.getTime())));
    const assignments = await tx.employeeShiftAssignment.findMany({
      where: {
        companyId,
        employeeId: { in: [...new Set(requests.map((request) => request.employeeId))] },
        effectiveFrom: { lte: latest },
        OR: [{ effectiveTo: null }, { effectiveTo: { gte: earliest } }],
      },
      include: { shift: true },
    });
    const assignmentsBy = new Map();
    for (const assignment of assignments) {
      assignmentsBy.set(assignment.employeeId, [...(assignmentsBy.get(assignment.employeeId) || []), assignment]);
    }

    const unknown = [];
    const frozen = [];
    const frozenMonths = new Set();
    const changes = [];
    for (const request of requests) {
      const own = assignmentsBy.get(request.employeeId) || [];
      const chargedDates = chargedDatesOf(request, own);
      if (!chargedDates) {
        unknown.push(leaveRef(request));
        continue;
      }
      const from = formatDateOnly(request.fromDate);
      const to = formatDateOnly(request.toDate);
      const change = adjustLeaveForHoliday({
        from,
        to,
        dayPart: request.dayPart,
        days: Number(request.days),
        chargedDates,
        assignments: own,
        addedDate,
        removedDate,
      });
      if (!change) {
        continue;
      }
      const span = monthsBetween(from, to);
      const unlocked = span.filter((month) => !months.has(month));
      const closed = span.filter((month) => months.get(month) === 'CLOSED');
      if (unlocked.length > 0) {
        unknown.push(leaveRef(request));
      } else if (closed.length > 0) {
        closed.forEach((month) => frozenMonths.add(month));
        frozen.push(leaveRef(request));
      } else {
        changes.push({ request, change });
      }
    }

    if (unknown.length > 0) {
      throw new ConflictError(
        'Some leave requests on this date cannot be adjusted automatically. Cancel them first',
        { count: unknown.length, leaveRequests: unknown.slice(0, BLOCKER_SAMPLE_LIMIT) }
      );
    }
    if (frozen.length > 0) {
      const list = [...frozenMonths].sort();
      throw new ConflictError(
        `Leave on this date also covers closed month ${list.join(', ')}. Reopen it first`,
        { months: list, count: frozen.length, leaveRequests: frozen.slice(0, BLOCKER_SAMPLE_LIMIT) }
      );
    }

    await this.adjustBalances(tx, companyId, changes);

    for (const { request, change } of changes) {
      await tx.leaveRequest.update({
        where: { id: request.id },
        data: change.cancel
          ? {
              status: 'CANCELLED',
              cancelledByUserId: actorId,
              cancelledAt: new Date(),
              cancellationReason: `Cancelled automatically: ${addedDate} is now a company holiday (${name})`,
            }
          : { days: change.days, chargedDates: change.chargedDates.map(toDateOnly) },
      });
      if (change.cancel) {
        impact.leaveRequestsCancelled += 1;
      } else {
        impact.leaveRequestsAdjusted += 1;
      }
      impact.leaveChanges.push({
        ...leaveRef(request),
        previousStatus: request.status,
        status: change.cancel ? 'CANCELLED' : request.status,
        previousDays: Number(request.days),
        days: change.days,
        balanceChange: request.leaveType.isPaid ? roundDays(-change.delta) || 0 : 0,
      });
    }
  }

  /** Applies the net change per balance, so a refund in the same change can pay for a new charge. */
  async adjustBalances(tx, companyId, changes) {
    const groups = new Map();
    for (const { request, change } of changes) {
      if (!request.leaveType.isPaid || change.delta === 0) {
        continue;
      }
      const year = Number(formatDateOnly(request.fromDate).slice(0, 4));
      const key = `${request.employeeId}:${request.leaveTypeId}:${year}`;
      const group = groups.get(key) || { request, year, used: 0, pending: 0, requests: [] };
      const field = request.status === 'PENDING' ? 'pending' : 'used';
      group[field] = roundDays(group[field] + change.delta);
      group.requests.push(leaveRef(request));
      groups.set(key, group);
    }

    const short = [];
    const updates = [];
    for (const key of [...groups.keys()].sort()) {
      const group = groups.get(key);
      const [balance] = await tx.$queryRaw`
        SELECT id, allocated, used, pending FROM leave_balances
        WHERE company_id = ${companyId}::uuid
          AND employee_id = ${group.request.employeeId}::uuid
          AND leave_type_id = ${group.request.leaveTypeId}::uuid
          AND year = ${group.year}
        FOR UPDATE
      `;
      const allocated = Number(balance?.allocated || 0);
      const used = roundDays(Number(balance?.used || 0) + group.used);
      const pending = roundDays(Number(balance?.pending || 0) + group.pending);
      if (!balance || used < 0 || pending < 0) {
        throw new ConflictError('Leave balance is inconsistent for an affected employee', {
          leaveRequests: group.requests.slice(0, BLOCKER_SAMPLE_LIMIT),
        });
      }
      const missing = roundDays(used + pending - allocated);
      if (missing > 0) {
        short.push({ ...group.requests[0], year: group.year, missingDays: missing });
        continue;
      }
      updates.push({ id: balance.id, used, pending });
    }

    if (short.length > 0) {
      throw new ConflictError(
        'Some employees do not have enough leave balance to cover this day. Add balance or cancel their leave first',
        { count: short.length, leaveRequests: short.slice(0, BLOCKER_SAMPLE_LIMIT) }
      );
    }
    for (const { id, used, pending } of updates) {
      await tx.leaveBalance.update({ where: { id }, data: { used, pending } });
    }
  }
}

module.exports = new HolidaysModel();
