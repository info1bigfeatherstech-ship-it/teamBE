const { scopeEmployees } = require('../../../common/security/team-scope');
const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { ConflictError, NotFoundError, ForbiddenError } = require('../../../common/errors/AppError');
const { assertCanAssignRole, assertCanManageLogin } = require('../../roles/utils/role-policy');
const { SYSTEM_ROLE_CODES } = require('../../roles/constants/roles.constants');
const { lockEmail } = require('../../../common/utils/email-lock');
const { scopedWhere, withCompanyId, requireCompanyId } = require('../../../common/tenant/context');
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
    const companyId = requireCompanyId();
    const [row] = await tx.$queryRaw`
      SELECT id, is_active AS "isActive" FROM departments
      WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
    `;
    return row || null;
  }

  async lockDesignation(tx, id) {
    const companyId = requireCompanyId();
    const [row] = await tx.$queryRaw`
      SELECT id, is_active AS "isActive" FROM designations
      WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
    `;
    return row || null;
  }

  async lockEmployee(tx, id) {
    const companyId = requireCompanyId();
    const [row] = await tx.$queryRaw`
      SELECT id, is_active AS "isActive", reporting_manager_id AS "reportingManagerId", user_id AS "userId"
      FROM employees WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
    `;
    return row || null;
  }

  /** Confirms, under a lock, that the role can still be given to a new login. */
  async lockAssignableRole(tx, roleId, actor) {
    const [role] = await tx.$queryRaw`
      SELECT code, is_active AS "isActive" FROM roles WHERE id = ${roleId}::uuid FOR SHARE
    `;
    if (!role) {
      throw new NotFoundError('Role not found');
    }
    assertCanAssignRole(actor, role.code);
    if (!role.isActive) {
      throw new ForbiddenError('Cannot assign an inactive role');
    }
    return role;
  }

  async lockLinkedLogin(tx, userId) {
    const [login] = await tx.$queryRaw`
      SELECT u.id, u.is_active AS "isActive", u.role_id AS "roleId", r.code AS "roleCode"
      FROM users u JOIN roles r ON r.id = u.role_id
      WHERE u.id = ${userId}::uuid AND u.company_id = ${requireCompanyId()}::uuid
      FOR UPDATE OF u
    `;
    return login || null;
  }

  async findById(id, scope) {
    try {
      return await this.db.employee.findFirst({ where: scopedWhere(scopeEmployees({ id }, scope)), include: employeeInclude() });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async findByCode(employeeCode) {
    try {
      return await this.db.employee.findFirst({ where: scopedWhere({ employeeCode }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee by code');
    }
  }

  async findByEmail(email) {
    try {
      return await this.db.employee.findFirst({ where: scopedWhere({ email }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee by email');
    }
  }

  async findByUserId(userId) {
    try {
      return await this.db.employee.findFirst({ where: scopedWhere({ userId }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee by user');
    }
  }

  async findActiveByUserId(userId) {
    try {
      return await this.db.employee.findFirst({
        where: { companyId: requireCompanyId(), userId, isActive: true },
        include: employeeInclude(),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch employee');
    }
  }

  async findManagerLink(id) {
    try {
      return await this.db.employee.findFirst({
        where: scopedWhere({ id }),
        select: {
          id: true,
          isActive: true,
          reportingManagerId: true,
          user: { select: { isActive: true, role: { select: { code: true } } } },
        },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch reporting manager');
    }
  }

  async countDirectReports(employeeId) {
    try {
      return await this.db.employee.count({
        where: scopedWhere({ reportingManagerId: employeeId }),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to count direct reports');
    }
  }

  async countManagedProjects(employeeId) {
    try {
      return await this.db.taskProject.count({
        where: scopedWhere({ managerEmployeeId: employeeId, isActive: true }),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to count managed projects');
    }
  }

  async countProjectLeadRoles(employeeId) {
    try {
      return await this.db.taskProjectLead.count({
        where: scopedWhere({ employeeId }),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to count project lead roles');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.employee.findMany({ where: scoped, skip, take, orderBy, include: employeeInclude() }),
        this.db.employee.count({ where: scoped }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list employees');
    }
  }

  async updateById(id, data, actor) {
    try {
      return await this.db.$transaction(async (tx) => {
        if (data.email !== undefined) {
          await lockEmail(tx, data.email, requireCompanyId());
        }
        const locked = await this.lockEmployee(tx, id);
        if (!locked) {
          throw new NotFoundError('Employee not found');
        }

        if (locked.userId) {
          const reactivating = data.isActive === true && !locked.isActive;
          let emailChanging = false;
          if (data.email !== undefined) {
            const current = await tx.employee.findUnique({ where: { id }, select: { email: true } });
            emailChanging = current.email !== data.email;
          }
          if (emailChanging || reactivating) {
            const login = await this.lockLinkedLogin(tx, locked.userId);
            if (login && emailChanging) {
              assertCanManageLogin(actor, login.roleCode, 'change the email of');
            }
            if (login && reactivating) {
              assertCanManageLogin(actor, login.roleCode, 'reactivate');
            }
          }
        }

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

        if (employee.userId) {
          const userChanges = {
            ...(data.firstName !== undefined ? { firstName: employee.firstName } : {}),
            ...(data.lastName !== undefined ? { lastName: employee.lastName } : {}),
            ...(data.email !== undefined ? { email: employee.email } : {}),
            ...(data.isActive === true && !locked.isActive ? { isActive: true } : {}),
          };
          if (Object.keys(userChanges).length > 0) {
            await tx.user.update({ where: { id: employee.userId }, data: userChanges });
            return tx.employee.findUnique({ where: { id }, include: employeeInclude() });
          }
        }

        return employee;
      });
    } catch (error) {
      throw mapWriteError(error, 'Failed to update employee');
    }
  }

  async lockEmployeeForLogin(tx, employeeId, action = 'creating') {
    const locked = await this.lockEmployee(tx, employeeId);
    if (!locked) {
      throw new NotFoundError('Employee not found');
    }
    if (locked.userId) {
      throw new ConflictError('Employee already has a login');
    }
    if (!locked.isActive) {
      throw new ConflictError(`Activate the employee before ${action} a login`);
    }
    return tx.employee.findUnique({
      where: { id: employeeId },
      select: { id: true, email: true, firstName: true, lastName: true },
    });
  }

  async createLogin(employeeId, userData, actor) {
    try {
      return await this.db.$transaction(async (tx) => {
        const current = await this.lockEmployeeForLogin(tx, employeeId);
        await this.lockAssignableRole(tx, userData.roleId, actor);
        const user = await tx.user.create({
          data: {
            ...userData,
            companyId: requireCompanyId(),
            email: current.email,
            firstName: current.firstName,
            lastName: current.lastName,
          },
        });
        return tx.employee.update({
          where: { id: employeeId },
          data: { userId: user.id },
          include: employeeInclude(),
        });
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new ConflictError('A user with this employee email already exists. Link that user instead');
      }
      throw mapWriteError(error, 'Failed to create employee login');
    }
  }

  /** Attaches an existing standalone user whose email matches the employee. */
  async linkLogin(employeeId, userId) {
    try {
      return await this.db.$transaction(async (tx) => {
        const current = await this.lockEmployeeForLogin(tx, employeeId, 'linking');
        const companyId = requireCompanyId();
        const [lockedUser] = await tx.$queryRaw`
          SELECT id FROM users WHERE id = ${userId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE
        `;
        if (!lockedUser) {
          throw new NotFoundError('User not found');
        }
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: {
            email: true,
            isActive: true,
            companyId: true,
            role: { select: { isActive: true } },
            employee: { select: { employeeCode: true } },
          },
        });
        if (user.companyId !== companyId) {
          throw new NotFoundError('User not found');
        }

        if (user.employee) {
          throw new ConflictError(`This user is already linked to employee ${user.employee.employeeCode}`);
        }
        if (!user.isActive) {
          throw new ConflictError('Activate the user before linking it to an employee');
        }
        if (!user.role.isActive) {
          throw new ConflictError('Assign an active role to the user before linking it');
        }
        if (user.email.toLowerCase() !== current.email.toLowerCase()) {
          throw new ConflictError('User email must match the employee email to link them');
        }

        await tx.user.update({
          where: { id: userId },
          data: { email: current.email, firstName: current.firstName, lastName: current.lastName },
        });
        return tx.employee.update({
          where: { id: employeeId },
          data: { userId },
          include: employeeInclude(),
        });
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new ConflictError('This user is already linked to an employee');
      }
      throw mapWriteError(error, 'Failed to link user to employee');
    }
  }

  /**
   * Deactivates the employee and, when linked, the login account. Returns null when the
   * employee is missing or already inactive.
   */
  async deactivateWithUser(id, reason, actor) {
    try {
      return await this.db.$transaction(async (tx) => {
        const locked = await this.lockEmployee(tx, id);
        if (!locked || !locked.isActive) {
          return null;
        }

        if (locked.userId) {
          if (locked.userId === actor?.id) {
            throw new ForbiddenError('You cannot deactivate your own employee record');
          }
          const login = await this.lockLinkedLogin(tx, locked.userId);
          if (login) {
            assertCanManageLogin(actor, login.roleCode, 'deactivate');
            if (login.roleCode === SYSTEM_ROLE_CODES.ADMIN && login.isActive) {
              const activeAdmins = await tx.user.count({ where: { roleId: login.roleId, isActive: true } });
              if (activeAdmins <= 1) {
                throw new ForbiddenError('The last active admin cannot be deactivated');
              }
            }
          }
        }

        await tx.employee.update({ where: { id }, data: { isActive: false } });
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
}

module.exports = new EmployeesModel();
