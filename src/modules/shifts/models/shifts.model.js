const { scopeEmployees } = require('../../../common/security/team-scope');
const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { ConflictError } = require('../../../common/errors/AppError');
const { toDateOnly, formatDateOnly, addDays } = require('../utils/shift-time');
const attendanceModel = require('../../attendance/models/attendance.model');
const { scopedWhere, withCompanyId, requireCompanyId } = require('../../../common/tenant/context');

const assignmentInclude = {
  shift: true,
  employee: {
    select: {
      id: true,
      employeeCode: true,
      firstName: true,
      lastName: true,
      isActive: true,
    },
  },
};

function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

function mapWriteError(error, fallbackMessage) {
  if (error?.code === 'P2002') {
    return new ConflictError('Shift name or code already exists');
  }
  return mapPrismaError(error, fallbackMessage);
}

class ShiftsModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  async create(data) {
    try {
      return await this.db.shift.create({ data: withCompanyId(data) });
    } catch (error) {
      throw mapWriteError(error, 'Failed to create shift');
    }
  }

  async findById(id) {
    try {
      return await this.db.shift.findFirst({ where: scopedWhere({ id }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch shift');
    }
  }

  async findByCode(code) {
    try {
      return await this.db.shift.findFirst({ where: scopedWhere({ code }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch shift by code');
    }
  }

  async findByName(name) {
    try {
      return await this.db.shift.findFirst({
        where: scopedWhere({ name: { equals: escapeLikePattern(name), mode: 'insensitive' } }),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch shift by name');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.shift.findMany({ where: scoped, skip, take, orderBy }),
        this.db.shift.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list shifts');
    }
  }

  /**
   * Runs the update under the same shift lock that assignment takes, so timing
   * cannot change while the shift is being assigned.
   */
  async updateLocked(id, today, buildChanges) {
    try {
      return await this.db.$transaction(async (tx) => {
        const companyId = requireCompanyId();
        const [row] = await tx.$queryRaw`
          SELECT id FROM shifts WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
        `;
        if (!row) {
          return { status: 'missing' };
        }

        const shift = await tx.shift.findUnique({ where: { id } });
        const assignmentCount = await tx.employeeShiftAssignment.count({ where: { shiftId: id } });
        const data = buildChanges(shift, assignmentCount);

        if (data.isActive === false && shift.isActive) {
          const inUse = await tx.employeeShiftAssignment.count({
            where: {
              shiftId: id,
              employee: { isActive: true },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDateOnly(today) } }],
            },
          });
          if (inUse > 0) {
            return { status: 'in_use' };
          }
        }

        return { status: 'ok', shift: await tx.shift.update({ where: { id }, data }) };
      });
    } catch (error) {
      throw mapWriteError(error, 'Failed to update shift');
    }
  }

  /**
   * Locks the shift and refuses deactivation while an active employee is still on it
   * today or has a future assignment to it.
   */
  async deactivateIfUnused(id, today) {
    try {
      return await this.db.$transaction(async (tx) => {
        const [row] = await tx.$queryRaw`
          SELECT id, is_active AS "isActive" FROM shifts
          WHERE id = ${id}::uuid AND company_id = ${requireCompanyId()}::uuid FOR UPDATE
        `;

        if (!row) {
          return { status: 'missing' };
        }
        if (!row.isActive) {
          return { status: 'inactive' };
        }

        const inUse = await tx.employeeShiftAssignment.count({
          where: {
            shiftId: id,
            employee: { isActive: true },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: toDateOnly(today) } }],
          },
        });

        if (inUse > 0) {
          return { status: 'in_use' };
        }

        const shift = await tx.shift.update({ where: { id }, data: { isActive: false } });
        return { status: 'ok', shift };
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to deactivate shift');
    }
  }

  async findAssignments({ where, skip, take }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.employeeShiftAssignment.findMany({
          where: scoped,
          skip,
          take,
          orderBy: [{ effectiveFrom: 'desc' }, { id: 'asc' }],
          include: assignmentInclude,
        }),
        this.db.employeeShiftAssignment.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list shift assignments');
    }
  }

  async findEmployeeById(id, scope) {
    try {
      return await this.db.employee.findFirst({
        where: scopedWhere(scopeEmployees({ id }, scope)),
        select: { id: true, isActive: true, dateOfJoining: true },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async findHolidayOnDate(dateOnly) {
    try {
      return await this.db.holiday.findFirst({
        where: scopedWhere({ date: toDateOnly(dateOnly) }),
        select: { id: true, name: true },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch holiday for date');
    }
  }

  async findAssignmentOnDate(employeeId, dateOnly) {
    try {
      const date = toDateOnly(dateOnly);
      return await this.db.employeeShiftAssignment.findFirst({
        where: {
          employeeId,
          effectiveFrom: { lte: date },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: date } }],
        },
        include: assignmentInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch shift for date');
    }
  }

  /**
   * Closes the open assignment on the day before the new one starts, then opens the new one.
   * The employee row is locked so two assignments cannot both stay open.
   */
  async assign({ employeeId, shiftId, effectiveFrom }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const companyId = requireCompanyId();
        const [employee] = await tx.$queryRaw`
          SELECT id, company_id AS "companyId", is_active AS "isActive", date_of_joining AS "dateOfJoining"
          FROM employees WHERE id = ${employeeId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
        `;

        if (!employee) {
          return { status: 'employee_missing' };
        }
        if (!employee.isActive) {
          return { status: 'employee_inactive' };
        }

        const [shift] = await tx.$queryRaw`
          SELECT id, is_active AS "isActive" FROM shifts
          WHERE id = ${shiftId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
        `;

        if (!shift) {
          return { status: 'shift_missing' };
        }
        if (!shift.isActive) {
          return { status: 'shift_inactive' };
        }

        const joining = formatDateOnly(employee.dateOfJoining);
        if (effectiveFrom < joining) {
          return { status: 'before_joining' };
        }

        const open = await tx.employeeShiftAssignment.findFirst({
          where: { employeeId, effectiveTo: null },
        });

        if (open) {
          const openFrom = formatDateOnly(open.effectiveFrom);
          if (effectiveFrom <= openFrom) {
            return { status: 'not_after_current' };
          }
          if (open.shiftId === shiftId) {
            return { status: 'same_shift' };
          }
        }

        const overlap = await tx.employeeShiftAssignment.findFirst({
          where: { employeeId, effectiveTo: { gte: toDateOnly(effectiveFrom) } },
        });
        if (overlap) {
          return { status: 'conflict' };
        }

        const laterPunch = await tx.punch.findFirst({
          where: { employeeId, shiftDate: { gte: toDateOnly(effectiveFrom) } },
          select: { id: true },
        });
        if (laterPunch) {
          return { status: 'punches_exist' };
        }

        if (open) {
          await tx.employeeShiftAssignment.update({
            where: { id: open.id },
            data: { effectiveTo: toDateOnly(addDays(effectiveFrom, -1)) },
          });
        }

        const assignment = await tx.employeeShiftAssignment.create({
          data: {
            companyId,
            employeeId,
            shiftId,
            effectiveFrom: toDateOnly(effectiveFrom),
          },
          include: assignmentInclude,
        });

        const affected = await tx.attendanceDay.findMany({
          where: { employeeId, date: { gte: toDateOnly(effectiveFrom) } },
          select: { date: true },
        });
        for (const row of affected) {
          const date = formatDateOnly(row.date);
          await attendanceModel.recalculateInTransaction(tx, employee, date, date);
        }

        return { status: 'ok', assignment };
      }, { timeout: 15000 });
    } catch (error) {
      if (error?.code === 'P2002' || error?.code === 'P2004' || error?.code === '23P01') {
        return { status: 'conflict' };
      }
      throw mapPrismaError(error, 'Failed to assign shift');
    }
  }
}

module.exports = new ShiftsModel();
