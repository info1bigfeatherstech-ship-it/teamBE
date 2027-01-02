const { scopeRecords } = require('../../../common/security/team-scope');
const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { toDateOnly, formatDateOnly, addDays } = require('../../shifts/utils/shift-time');
const { officeDateOf, officeTimeOf, resolveShiftDate } = require('../../punches/utils/punch-time');
const attendanceModel = require('../../attendance/models/attendance.model');
const { lockMonths, monthsBetween, assertDateOpen } = require('../../months/utils/month-lock');
const { scopedWhere, requireCompanyId } = require('../../../common/tenant/context');
const employeeSelect = {
  id: true,
  employeeCode: true,
  firstName: true,
  lastName: true,
  isActive: true,
};

const punchInclude = {
  employee: { select: employeeSelect },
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

const correctionInclude = {
  employee: { select: employeeSelect },
  punch: { include: punchInclude },
  createdBy: { select: { id: true, email: true, firstName: true, lastName: true } },
};

function snapshot(day) {
  return {
    status: day?.status || null,
    punchCount: day?.punchCount || 0,
    workedMinutes: day?.workedMinutes || 0,
  };
}

class CorrectionsModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  async lockEmployee(tx, employeeId) {
    const companyId = requireCompanyId();
    const [row] = await tx.$queryRaw`
      SELECT id, company_id AS "companyId", employee_code AS "employeeCode", is_active AS "isActive", date_of_joining AS "dateOfJoining",
             reporting_manager_id AS "reportingManagerId", user_id AS "userId"
      FROM employees WHERE id = ${employeeId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
    `;
    return row || null;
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

  async readDay(tx, employeeId, shiftDate) {
    return tx.attendanceDay.findUnique({
      where: { employeeId_date: { employeeId, date: toDateOnly(shiftDate) } },
      select: { status: true, punchCount: true, workedMinutes: true },
    });
  }

  async writeCorrection(tx, data) {
    return tx.punchCorrection.create({ data: { ...data, companyId: requireCompanyId() }, include: correctionInclude });
  }

  /**
   * Checks whether a MANUAL punch may be added for a locked employee.
   * With `expectedShiftDate` (correction requests), the punch must belong to that
   * date and cannot repeat any counted punch at the same instant.
   */
  async checkNewPunch(tx, employee, punchedAt, expectedShiftDate = null) {
    const companyId = requireCompanyId();
    const officeDate = officeDateOf(punchedAt);
    const joining = formatDateOnly(employee.dateOfJoining);
    if (officeDate < joining) {
      return { status: 'before_joining' };
    }
    // Only that day and the next can belong to a shift date.
    if (expectedShiftDate && (officeDate < expectedShiftDate || officeDate > addDays(expectedShiftDate, 1))) {
      return { status: 'outside_shift' };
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
      return { status: expectedShiftDate ? 'outside_shift' : 'no_shift' };
    }
    if (expectedShiftDate && resolved.shiftDate !== expectedShiftDate) {
      return { status: 'outside_shift' };
    }
    if (resolved.shiftDate < joining) {
      return { status: 'before_joining' };
    }
    await assertDateOpen(tx, companyId, resolved.shiftDate);

    const samePunch = await tx.punch.findFirst({
      where: {
        employeeId: employee.id,
        punchedAt,
        ...(expectedShiftDate ? { OR: [{ source: 'MANUAL' }, { isIgnored: false }] } : { source: 'MANUAL' }),
      },
    });
    if (samePunch) {
      return { status: 'duplicate_punch' };
    }
    return { status: 'ok', officeDate, resolved };
  }

  /**
   * Adds a MANUAL punch, recalculates that shift date, and stores the audit row.
   * The caller must hold the month lock and the employee row lock.
   */
  async addPunchInTransaction(tx, employee, { punchedAt, reason, actorId, expectedShiftDate = null }) {
    const companyId = requireCompanyId();
    const checked = await this.checkNewPunch(tx, employee, punchedAt, expectedShiftDate);
    if (checked.status !== 'ok') {
      return checked;
    }
    const { officeDate, resolved } = checked;

    const before = snapshot(await this.readDay(tx, employee.id, resolved.shiftDate));
    const punch = await tx.punch.create({
      data: {
        companyId,
        employeeId: employee.id,
        employeeCode: employee.employeeCode,
        punchedAt,
        officeDate: toDateOnly(officeDate),
        shiftDate: toDateOnly(resolved.shiftDate),
        shiftId: resolved.assignment.shiftId,
        method: 'MANUAL',
        source: 'MANUAL',
        recordedByUserId: actorId,
      },
    });

    await attendanceModel.recalculateInTransaction(tx, employee, resolved.shiftDate, resolved.shiftDate);
    const after = snapshot(await this.readDay(tx, employee.id, resolved.shiftDate));
    const correction = await this.writeCorrection(tx, {
      type: 'ADD',
      employeeId: employee.id,
      punchId: punch.id,
      shiftDate: toDateOnly(resolved.shiftDate),
      reason,
      previousStatus: before.status,
      newStatus: after.status,
      previousPunchCount: before.punchCount,
      newPunchCount: after.punchCount,
      previousWorkedMinutes: before.workedMinutes,
      newWorkedMinutes: after.workedMinutes,
      createdByUserId: actorId,
    });
    return { status: 'ok', correction };
  }

  /** Adds a corrected punch under the employee row lock. */
  async addPunch({ employeeId, punchedAt, reason, actorId }) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const officeDate = officeDateOf(punchedAt);
          // Night-shift checkout can belong to the previous day, so lock both months first.
          const companyId = requireCompanyId();
          await lockMonths(tx, companyId, monthsBetween(addDays(officeDate, -1), officeDate), 'share');

          const employee = await this.lockEmployee(tx, employeeId);
          if (!employee) {
            return { status: 'employee_missing' };
          }
          return this.addPunchInTransaction(tx, employee, { punchedAt, reason, actorId });
        },
        { timeout: 15000 }
      );
    } catch (error) {
      if (error?.code === 'P2002') {
        return { status: 'duplicate_punch' };
      }
      throw mapPrismaError(error, 'Failed to add a corrected punch');
    }
  }

  async setIgnored({ punchId, ignored, type, reason, actorId }) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const companyId = requireCompanyId();
          const found = await tx.punch.findFirst({
            where: { id: punchId, companyId },
            select: { employeeId: true, shiftDate: true },
          });
          if (!found) {
            return { status: 'punch_missing' };
          }
          await assertDateOpen(tx, companyId, formatDateOnly(found.shiftDate));

          const employee = await this.lockEmployee(tx, found.employeeId);
          if (!employee) {
            return { status: 'employee_missing' };
          }

          const [locked] = await tx.$queryRaw`
            SELECT id, shift_date AS "shiftDate", is_ignored AS "isIgnored"
            FROM punches WHERE id = ${punchId}::uuid FOR UPDATE
          `;
          if (!locked) {
            return { status: 'punch_missing' };
          }
          if (ignored && locked.isIgnored) {
            return { status: 'already_ignored' };
          }
          if (!ignored && !locked.isIgnored) {
            return { status: 'not_ignored' };
          }

          const shiftDate = formatDateOnly(locked.shiftDate);
          const before = snapshot(await this.readDay(tx, employee.id, shiftDate));
          await tx.punch.update({ where: { id: punchId }, data: { isIgnored: ignored } });
          await attendanceModel.recalculateInTransaction(tx, employee, shiftDate, shiftDate);
          const after = snapshot(await this.readDay(tx, employee.id, shiftDate));

          const correction = await this.writeCorrection(tx, {
            type,
            employeeId: employee.id,
            punchId,
            shiftDate: toDateOnly(shiftDate),
            reason,
            previousStatus: before.status,
            newStatus: after.status,
            previousPunchCount: before.punchCount,
            newPunchCount: after.punchCount,
            previousWorkedMinutes: before.workedMinutes,
            newWorkedMinutes: after.workedMinutes,
            createdByUserId: actorId,
          });
          return { status: 'ok', correction };
        },
        { timeout: 15000 }
      );
    } catch (error) {
      throw mapPrismaError(error, `Failed to ${type.toLowerCase()} punch`);
    }
  }

  async findById(id, scope) {
    try {
      return await this.db.punchCorrection.findFirst({ where: scopedWhere(scopeRecords({ id }, scope)), include: correctionInclude });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch correction');
    }
  }

  async findEmployeeByUserId(userId) {
    try {
      return await this.db.employee.findFirst({
        where: scopedWhere({ userId }),
        select: employeeSelect,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.punchCorrection.findMany({ where: scoped, skip, take, orderBy, include: correctionInclude }),
        this.db.punchCorrection.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list corrections');
    }
  }
}

module.exports = new CorrectionsModel();
