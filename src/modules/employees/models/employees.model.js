const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { ConflictError } = require('../../../common/errors/AppError');
const { revokeUserSessions } = require('../../../common/security/session');
const { todayInCompany, toDateOnly } = require('../../shifts/utils/shift-time');

function currentShiftInclude() {
  const today = toDateOnly(todayInCompany());
  return {
    where: {
      effectiveFrom: { lte: today },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: today } }],
    },
    include: { shift: true },
    take: 1,
    orderBy: { effectiveFrom: 'desc' },
  };
}

function employeeInclude() {
  return {
    department: true,
    designation: true,
    shiftAssignments: currentShiftInclude(),
    reportingManager: {
      select: { id: true, employeeCode: true, firstName: true, lastName: true, isActive: true },
    },
    user: {
      select: {
        id: true,
        email: true,
        isActive: true,
        mustChangePassword: true,
        role: { select: { id: true, name: true, code: true } },
      },
    },
  };
}

function mapWriteError(error, fallbackMessage) {
  if (error?.code === 'P2002') {
    const target = Array.isArray(error.meta?.target) ? error.meta.target.join(', ') : '';
    if (target.includes('employee_code')) {
      return new ConflictError('Employee code already exists');
    }
    if (target.includes('email')) {
      return new ConflictError('Employee email already exists');
    }
    if (target.includes('user_id')) {
      return new ConflictError('This user is already linked to an employee');
    }
    return new ConflictError('Employee already exists');
  }

  return mapPrismaError(error, fallbackMessage);
}

class EmployeesModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'ready',
    };
  }

  /** Locks the row so a department cannot be deactivated between this check and the insert. */
  async lockDepartment(tx, id) {
    const [row] = await tx.$queryRaw`
      SELECT id, is_active AS "isActive" FROM departments WHERE id = ${id}::uuid FOR UPDATE
    `;
    return row || null;
  }

  async lockDesignation(tx, id) {
    const [row] = await tx.$queryRaw`
      SELECT id, is_active AS "isActive" FROM designations WHERE id = ${id}::uuid FOR UPDATE
    `;
    return row || null;
  }

  async lockEmployee(tx, id) {
    const [row] = await tx.$queryRaw`
      SELECT id, is_active AS "isActive", reporting_manager_id AS "reportingManagerId", user_id AS "userId"
      FROM employees WHERE id = ${id}::uuid FOR UPDATE
    `;
    return row || null;
  }

  async findById(id) {
    try {
      return await this.db.employee.findUnique({ where: { id }, include: employeeInclude() });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async findByCode(employeeCode) {
    try {
      return await this.db.employee.findUnique({ where: { employeeCode } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee by code');
    }
  }

  async findByEmail(email) {
    try {
      return await this.db.employee.findUnique({ where: { email } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee by email');
    }
  }

  async findByUserId(userId) {
    try {
      return await this.db.employee.findUnique({ where: { userId } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee by user');
    }
  }

  async findManagerLink(id) {
    try {
      return await this.db.employee.findUnique({
        where: { id },
        select: { id: true, isActive: true, reportingManagerId: true },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch reporting manager');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const [items, total] = await this.db.$transaction([
        this.db.employee.findMany({ where, skip, take, orderBy, include: employeeInclude() }),
        this.db.employee.count({ where }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list employees');
    }
  }

  async createWithOptionalUser({ employee, user }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const createdUser = user ? await tx.user.create({ data: user }) : null;
        return tx.employee.create({
          data: { ...employee, userId: createdUser?.id || null },
          include: employeeInclude(),
        });
      });
    } catch (error) {
      throw mapWriteError(error, 'Failed to create employee');
    }
  }

  async updateById(id, data, userChanges) {
    try {
      return await this.db.$transaction(async (tx) => {
        const locked = await this.lockEmployee(tx, id);

        if (locked && data.dateOfJoining) {
          const earlier = await tx.employeeShiftAssignment.findFirst({
            where: { employeeId: id, effectiveFrom: { lt: data.dateOfJoining } },
            select: { id: true },
          });
          if (earlier) {
            throw new ConflictError('Joining date cannot be after an existing shift assignment');
          }
        }

        if (locked && data.isActive === true && !locked.isActive) {
          const shifts = await tx.$queryRaw`
            SELECT s.is_active AS "isActive"
            FROM shifts s
            WHERE s.id IN (
              SELECT a.shift_id FROM employee_shift_assignments a
              WHERE a.employee_id = ${id}::uuid
                AND (a.effective_to IS NULL OR a.effective_to >= ${todayInCompany()}::date)
            )
            ORDER BY s.id
            FOR UPDATE
          `;
          if (shifts.some((shift) => !shift.isActive)) {
            throw new ConflictError('Cannot reactivate an employee whose assigned shift is inactive');
          }
        }

        const employee = await tx.employee.update({
          where: { id },
          data,
          include: employeeInclude(),
        });

        if (userChanges && employee.userId) {
          await tx.user.update({ where: { id: employee.userId }, data: userChanges });
          return tx.employee.findUnique({ where: { id }, include: employeeInclude() });
        }

        return employee;
      });
    } catch (error) {
      throw mapWriteError(error, 'Failed to update employee');
    }
  }

  async createLogin(employeeId, userData) {
    try {
      return await this.db.$transaction(async (tx) => {
        const locked = await this.lockEmployee(tx, employeeId);
        if (!locked) {
          return { status: 'missing' };
        }
        if (locked.userId) {
          return { status: 'linked' };
        }

        const user = await tx.user.create({ data: userData });
        const employee = await tx.employee.update({
          where: { id: employeeId },
          data: { userId: user.id },
          include: employeeInclude(),
        });
        return { status: 'ok', employee };
      });
    } catch (error) {
      throw mapWriteError(error, 'Failed to create employee login');
    }
  }

  /**
   * Deactivates the employee and, when linked, the login account. Returns null when the
   * employee is missing or already inactive.
   */
  async deactivateWithUser(id, reason) {
    try {
      return await this.db.$transaction(async (tx) => {
        const updated = await tx.employee.updateMany({
          where: { id, isActive: true },
          data: { isActive: false },
        });

        if (updated.count !== 1) {
          return null;
        }

        const employee = await tx.employee.findUnique({ where: { id }, include: employeeInclude() });

        if (employee.userId) {
          await tx.user.update({ where: { id: employee.userId }, data: { isActive: false } });
          await revokeUserSessions(tx, employee.userId, reason);
          return tx.employee.findUnique({ where: { id }, include: employeeInclude() });
        }

        return employee;
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to deactivate employee');
    }
  }

  async countActiveAdmins(adminRoleId) {
    try {
      return await this.db.user.count({ where: { roleId: adminRoleId, isActive: true } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to count admin users');
    }
  }
}

module.exports = new EmployeesModel();
