const { scopeRecords } = require('../../../common/security/team-scope');
const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { toDateOnly, formatDateOnly, addDays } = require('../../shifts/utils/shift-time');
const { officeDateOf, officeTimeOf, resolveShiftDate } = require('../utils/punch-time');
const attendanceModel = require('../../attendance/models/attendance.model');
const { lockMonths, monthsBetween, assertMonthsOpen, closedMonthsIn } = require('../../months/utils/month-lock');
const { scopedWhere, requireCompanyId } = require('../../../common/tenant/context');
const { checkSelfAction, selfPunchState } = require('../utils/self-punch');
const { SELF_PUNCH_METHOD } = require('../constants/punches.constants');
const { defaultCompanySettings } = require('../../settings/constants/settings.constants');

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

  async findById(id, scope) {
    try {
      return await this.db.punch.findFirst({ where: scopedWhere(scopeRecords({ id }, scope)), include: punchInclude });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch punch');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.punch.findMany({ where: scoped, skip, take, orderBy, include: punchInclude }),
        this.db.punch.count({ where: scoped }),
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

  async resolveAt(tx, employeeId, officeDate, punchedAt) {
    const todayAssignment = await this.findAssignmentOnDate(tx, employeeId, officeDate);
    const yesterdayAssignment = await this.findAssignmentOnDate(tx, employeeId, addDays(officeDate, -1));
    const resolved = resolveShiftDate({
      officeDate,
      officeTime: officeTimeOf(punchedAt),
      todayAssignment,
      yesterdayAssignment,
    });
    return { resolved, yesterdayAssignment };
  }

  async findEmployeeByUserId(userId) {
    try {
      return await this.db.employee.findFirst({
        where: scopedWhere({ userId }),
        select: { id: true, companyId: true, isActive: true, dateOfJoining: true },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async readSelfPolicy(tx, companyId) {
    const settings =
      (await tx.companySetting.findFirst({
        where: { companyId },
        select: { attendanceSelfCheckInEnabled: true, attendanceRepeatPunchMinutes: true },
      })) || defaultCompanySettings();
    return {
      enabled: settings.attendanceSelfCheckInEnabled === true,
      repeatPunchMinutes: settings.attendanceRepeatPunchMinutes,
    };
  }

  async findDayPunches(tx, companyId, employeeId, shiftDate) {
    return tx.punch.findMany({
      where: { companyId, employeeId, shiftDate: toDateOnly(shiftDate), isIgnored: false },
      include: punchInclude,
      orderBy: [{ punchedAt: 'asc' }, { id: 'asc' }],
    });
  }

  /** Self check-in rules, checked while the employee row is locked. */
  async checkSelfPunch(tx, { companyId, employee, action, officeDate, shiftDate, punchedAt, yesterdayAssignment }) {
    const policy = await this.readSelfPolicy(tx, companyId);
    if (!policy.enabled) {
      return { status: 'self_disabled' };
    }
    const punches = await this.findDayPunches(tx, companyId, employee.id, shiftDate);
    const failure = checkSelfAction(action, punches, policy.repeatPunchMinutes, punchedAt);
    if (failure?.status === 'not_checked_in' && shiftDate === officeDate && yesterdayAssignment) {
      const previousDate = addDays(officeDate, -1);
      const previous = await this.findDayPunches(tx, companyId, employee.id, previousDate);
      if (selfPunchState(previous, policy.repeatPunchMinutes).state === 'CHECKED_IN') {
        return { status: 'window_closed', shiftDate: previousDate };
      }
    }
    return failure;
  }

  async readToday(employee, now = new Date()) {
    try {
      const companyId = requireCompanyId();
      return await this.db.$transaction(
        async (tx) => {
          const policy = await this.readSelfPolicy(tx, companyId);
          const officeDate = officeDateOf(now);
          const { resolved } = await this.resolveAt(tx, employee.id, officeDate, now);
          if (!resolved) {
            return { ...policy, shiftDate: null, shift: null, punches: [], monthClosed: false };
          }
          const punches = await this.findDayPunches(tx, companyId, employee.id, resolved.shiftDate);
          const closed = await closedMonthsIn(tx, companyId, resolved.shiftDate, resolved.shiftDate);
          return {
            ...policy,
            shiftDate: resolved.shiftDate,
            shift: resolved.assignment.shift,
            punches,
            monthClosed: closed.length > 0,
          };
        },
        { isolationLevel: 'RepeatableRead' }
      );
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch check-in status');
    }
  }

  /**
   * Locks the employee, resolves the shift for this office time, then stores one immutable punch.
   * With `selfAction`, the punch is a self check-in or check-out by recordedByUserId at server time.
   */
  async record({
    employeeCode,
    punchedAt,
    officeDate,
    selfAction,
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
        const companyId = requireCompanyId();
        let at = punchedAt;
        let day = officeDate;
        let employee;

        if (selfAction) {
          const requestedDay = officeDateOf(new Date());
          // The extra day covers a request that waits for the lock across midnight.
          await lockMonths(tx, companyId, monthsBetween(addDays(requestedDay, -1), addDays(requestedDay, 1)), 'share');
          [employee] = await tx.$queryRaw`
            SELECT id, company_id AS "companyId", employee_code AS "employeeCode", is_active AS "isActive", date_of_joining AS "dateOfJoining"
            FROM employees WHERE user_id = ${recordedByUserId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
          `;
          at = new Date();
          day = officeDateOf(at);
          if (!(await this.readSelfPolicy(tx, companyId)).enabled) {
            return { status: 'self_disabled' };
          }
        } else {
          await lockMonths(tx, companyId, monthsBetween(addDays(day, -1), day), 'share');
          [employee] = await tx.$queryRaw`
            SELECT id, company_id AS "companyId", employee_code AS "employeeCode", is_active AS "isActive", date_of_joining AS "dateOfJoining"
            FROM employees WHERE employee_code = ${employeeCode} AND company_id = ${companyId}::uuid FOR UPDATE
          `;
        }

        if (!employee) {
          return { status: 'employee_missing' };
        }
        if (!employee.isActive) {
          return { status: 'employee_inactive' };
        }

        const joining = formatDateOnly(employee.dateOfJoining);
        if (day < joining) {
          return { status: 'before_joining' };
        }

        const { resolved, yesterdayAssignment } = await this.resolveAt(tx, employee.id, day, at);

        if (!resolved) {
          return { status: 'no_shift' };
        }
        if (resolved.shiftDate < joining) {
          return { status: 'before_joining' };
        }
        await assertMonthsOpen(tx, companyId, resolved.shiftDate, resolved.shiftDate);

        if (selfAction) {
          const failure = await this.checkSelfPunch(tx, {
            companyId,
            employee,
            action: selfAction,
            officeDate: day,
            shiftDate: resolved.shiftDate,
            punchedAt: at,
            yesterdayAssignment,
          });
          if (failure) {
            return failure;
          }
        }

        if (rawEventId) {
          const sameEvent = await tx.punch.findFirst({ where: { companyId, rawEventId } });
          if (sameEvent) {
            return { status: 'duplicate_event' };
          }
        }

        const samePunch = await tx.punch.findFirst({
          where: { employeeId: employee.id, punchedAt: at, source },
        });
        if (samePunch) {
          return { status: 'duplicate_punch' };
        }

        const punch = await tx.punch.create({
          data: {
            companyId,
            employeeId: employee.id,
            employeeCode: employee.employeeCode,
            punchedAt: at,
            officeDate: toDateOnly(day),
            shiftDate: toDateOnly(resolved.shiftDate),
            shiftId: resolved.assignment.shiftId,
            method: selfAction ? SELF_PUNCH_METHOD : method,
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
      }, { timeout: 15000 });
    } catch (error) {
      if (error?.code === 'P2002') {
        return { status: 'duplicate_punch' };
      }
      throw mapPrismaError(error, 'Failed to record punch');
    }
  }
}

module.exports = new PunchesModel();
