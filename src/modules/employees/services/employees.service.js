const { resolveTeamScope, scopeEmployees } = require('../../../common/security/team-scope');
const employeesModel = require('../models/employees.model');
const employeesConstants = require('../constants/employees.constants');
const departmentsModel = require('../../organization/models/departments.model');
const designationsModel = require('../../organization/models/designations.model');
const usersModel = require('../../users/models/users.model');
const rolesModel = require('../../roles/models/roles.model');
const env = require('../../../config/env');
const logger = require('../../../config/logger');
const { hashPassword } = require('../../../common/security/password');
const { SESSION_END_REASONS } = require('../../../common/security/session');
const {
  NotFoundError,
  ConflictError,
  ForbiddenError,
} = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const { SYSTEM_ROLE_CODES } = require('../../roles/constants/roles.constants');
const { assertCanAssignRole, assertCanManageLogin } = require('../../roles/utils/role-policy');
const { getRequiredPrisma } = require('../../../config/database');
const { lockEmail } = require('../../../common/utils/email-lock');
const { mapPrismaError } = require('../../../common/errors/prisma-error');

const { MAX_MANAGER_CHAIN } = employeesConstants;

function toDateOnly(value) {
  return new Date(`${value}T00:00:00.000Z`);
}

function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

class EmployeesService {
  async getStatus() {
    return employeesModel.getStatus(employeesConstants.MODULE_NAME);
  }

  async assertUnique({ employeeCode, email }, ownId = null) {
    if (employeeCode !== undefined) {
      const sameCode = await employeesModel.findByCode(employeeCode);
      if (sameCode && sameCode.id !== ownId) {
        throw new ConflictError(`Employee code '${employeeCode}' already exists`);
      }
    }

    if (email !== undefined) {
      const sameEmail = await employeesModel.findByEmail(email);
      if (sameEmail && sameEmail.id !== ownId) {
        throw new ConflictError(`Employee email '${email}' already exists`);
      }
    }
  }

  async assertActiveDepartment(departmentId) {
    const department = await departmentsModel.findById(departmentId);
    if (!department) {
      throw new NotFoundError('Department not found');
    }
    if (!department.isActive) {
      throw new ConflictError('Cannot assign an inactive department');
    }
    return department;
  }

  async assertActiveDesignation(designationId) {
    const designation = await designationsModel.findById(designationId);
    if (!designation) {
      throw new NotFoundError('Designation not found');
    }
    if (!designation.isActive) {
      throw new ConflictError('Cannot assign an inactive designation');
    }
    return designation;
  }

  async assertAssignableRole(roleId, actor) {
    const role = await rolesModel.findById(roleId);
    if (!role) {
      throw new NotFoundError('Role not found');
    }
    assertCanAssignRole(actor, role.code);
    if (!role.isActive) {
      throw new ForbiddenError('Cannot assign an inactive role');
    }
    return role;
  }

  async assertReportingManager(managerId, employeeId = null) {
    if (!managerId) {
      return;
    }

    if (managerId === employeeId) {
      throw new ConflictError('An employee cannot report to themselves');
    }

    let currentId = managerId;
    const seen = new Set();

    for (let depth = 0; depth < MAX_MANAGER_CHAIN; depth += 1) {
      if (seen.has(currentId)) {
        throw new ConflictError('Reporting manager would create a cycle');
      }
      seen.add(currentId);

      const manager = await employeesModel.findManagerLink(currentId);
      if (!manager) {
        throw new NotFoundError('Reporting manager not found');
      }
      if (depth === 0 && !manager.isActive) {
        throw new ConflictError('Cannot assign an inactive reporting manager');
      }
      if (depth === 0 && manager.user?.role?.code && manager.user.role.code !== SYSTEM_ROLE_CODES.MANAGER) {
        throw new ConflictError('Reporting manager must have the MANAGER login role');
      }
      if (manager.id === employeeId) {
        throw new ConflictError('Reporting manager would create a cycle');
      }
      if (!manager.reportingManagerId) {
        return;
      }
      currentId = manager.reportingManagerId;
    }

    throw new ConflictError('Reporting manager chain is too deep');
  }

  async assertLoginRoleFitsEmployee(employeeId, roleCode) {
    const reports = await employeesModel.countDirectReports(employeeId);
    if (reports > 0 && roleCode !== SYSTEM_ROLE_CODES.MANAGER) {
      throw new ConflictError('An employee with direct reports must keep the MANAGER login role');
    }

    const managedProjects = await employeesModel.countManagedProjects(employeeId);
    if (managedProjects > 0 && roleCode !== SYSTEM_ROLE_CODES.MANAGER) {
      throw new ConflictError('A project manager must keep the MANAGER login role');
    }

    const leadRoles = await employeesModel.countProjectLeadRoles(employeeId);
    if (leadRoles > 0 && roleCode !== SYSTEM_ROLE_CODES.TEAM_LEAD) {
      throw new ConflictError('A project team lead must keep the TEAM_LEAD login role');
    }
  }

  async resolveLoginRole(roleId, actor) {
    if (roleId) {
      return this.assertAssignableRole(roleId, actor);
    }
    assertCanAssignRole(actor, SYSTEM_ROLE_CODES.EMPLOYEE);
    const role = await rolesModel.findByCode(SYSTEM_ROLE_CODES.EMPLOYEE);
    if (!role || !role.isActive) {
      throw new ConflictError('Default EMPLOYEE role is not available. Send a roleId');
    }
    return role;
  }

  async buildUserData({ email, firstName, lastName, roleId, password, linkHint, actor }) {
    const role = await this.resolveLoginRole(roleId, actor);
    const existing = await usersModel.findByEmail(email);
    if (existing) {
      throw new ConflictError(
        existing.employee ? `User email '${email}' already exists` : `User email '${email}' already exists. ${linkHint}`,
        { userId: existing.id }
      );
    }

    return {
      companyId: actor.companyId,
      email,
      firstName,
      lastName,
      roleId: role.id,
      passwordHash: await hashPassword(password),
      mustChangePassword: true,
      temporaryPasswordExpiresAt: new Date(Date.now() + env.auth.temporaryPasswordLifetimeMs),
      isActive: true,
    };
  }

  async createEmployee(payload, actor) {
    await this.assertUnique(payload);
    await this.assertActiveDepartment(payload.departmentId);
    await this.assertActiveDesignation(payload.designationId);
    await this.assertReportingManager(payload.reportingManagerId);

    const user = payload.login
      ? await this.buildUserData({
          email: payload.email,
          firstName: payload.firstName,
          lastName: payload.lastName,
          roleId: payload.login.roleId,
          password: payload.login.password,
          actor,
          linkHint: 'Create the employee without a login, then an admin can link this user',
        })
      : null;

    try {
      return await getRequiredPrisma().$transaction(async (tx) => {
        await lockEmail(tx, payload.email, actor.companyId);
        const department = await employeesModel.lockDepartment(tx, payload.departmentId);
        const designation = await employeesModel.lockDesignation(tx, payload.designationId);

        if (!department) {
          throw new NotFoundError('Department not found');
        }
        if (!department.isActive) {
          throw new ConflictError('Cannot assign an inactive department');
        }
        if (!designation) {
          throw new NotFoundError('Designation not found');
        }
        if (!designation.isActive) {
          throw new ConflictError('Cannot assign an inactive designation');
        }

        if (user) {
          await employeesModel.lockAssignableRole(tx, user.roleId, actor);
        }
        const createdUser = user ? await tx.user.create({ data: user }) : null;
        return tx.employee.create({
          data: {
            employeeCode: payload.employeeCode,
            firstName: payload.firstName,
            lastName: payload.lastName,
            email: payload.email,
            phone: payload.phone || null,
            departmentId: payload.departmentId,
            designationId: payload.designationId,
            reportingManagerId: payload.reportingManagerId || null,
            dateOfJoining: toDateOnly(payload.dateOfJoining),
            companyId: actor.companyId,
            employmentType: payload.employmentType,
            userId: createdUser?.id || null,
          },
          include: {
            department: true,
            designation: true,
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
          },
        });
      });
    } catch (error) {
      if (error?.code === 'P2002') {
        throw new ConflictError('Employee code, email, or login already exists');
      }
      throw mapPrismaError(error, 'Failed to create employee');
    }
  }

  async getEmployeeById(id) {
    const employee = await employeesModel.findById(id);
    if (!employee) {
      throw new NotFoundError('Employee not found');
    }
    return employee;
  }

  /** Read path for API callers. Internal write paths use getEmployeeById. */
  async getVisibleEmployee(id, actor) {
    const employee = await employeesModel.findById(id, await resolveTeamScope(actor));
    if (!employee) {
      throw new NotFoundError('Employee not found');
    }
    return employee;
  }

  async getOwnEmployee(actor) {
    const employee = await employeesModel.findActiveByUserId(actor.id);
    if (!employee) {
      throw new NotFoundError('No employee record is linked to this login');
    }
    return employee;
  }

  async listEmployees(query = {}, actor) {
    const scope = await resolveTeamScope(actor);
    const pagination = getPagination(query);
    const where = {};

    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }
    if (query.departmentId) {
      where.departmentId = query.departmentId;
    }
    if (query.designationId) {
      where.designationId = query.designationId;
    }
    if (query.search) {
      const search = escapeLikePattern(query.search);
      where.OR = [
        { employeeCode: { contains: search, mode: 'insensitive' } },
        { firstName: { contains: search, mode: 'insensitive' } },
        { lastName: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ];
    }

    const { items, total } = await employeesModel.findMany({
      where: scopeEmployees(where, scope),
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'firstName']: query.sortOrder || 'asc' }, { id: 'asc' }],
    });

    return {
      items,
      meta: getPaginationMeta({
        page: pagination.page,
        pageSize: pagination.pageSize,
        total,
      }),
    };
  }

  async updateEmployee(id, payload, actor) {
    const employee = await this.getEmployeeById(id);

    const linkedRole = employee.user?.role?.code;
    if (linkedRole) {
      if (payload.email !== undefined && payload.email !== employee.email) {
        assertCanManageLogin(actor, linkedRole, 'change the email of');
      }
      if (payload.isActive === true && !employee.isActive) {
        assertCanManageLogin(actor, linkedRole, 'reactivate');
      }
    }

    await this.assertUnique(payload, id);

    if (payload.departmentId && payload.departmentId !== employee.departmentId) {
      await this.assertActiveDepartment(payload.departmentId);
    }
    if (payload.designationId && payload.designationId !== employee.designationId) {
      await this.assertActiveDesignation(payload.designationId);
    }
    if (payload.reportingManagerId !== undefined) {
      await this.assertReportingManager(payload.reportingManagerId, id);
    }

    if (payload.isActive === true && !employee.isActive) {
      await this.assertActiveDepartment(payload.departmentId || employee.departmentId);
      await this.assertActiveDesignation(payload.designationId || employee.designationId);
    }

    if (payload.email && payload.email !== employee.email && employee.userId) {
      const sameUserEmail = await usersModel.findByEmail(payload.email);
      if (sameUserEmail && sameUserEmail.id !== employee.userId) {
        throw new ConflictError(`User email '${payload.email}' already exists`);
      }
    }

    if (payload.isActive === false && employee.isActive) {
      throw new ConflictError('Use DELETE to deactivate an employee');
    }

    const changes = {
      ...(payload.employeeCode !== undefined ? { employeeCode: payload.employeeCode } : {}),
      ...(payload.firstName !== undefined ? { firstName: payload.firstName } : {}),
      ...(payload.lastName !== undefined ? { lastName: payload.lastName } : {}),
      ...(payload.email !== undefined ? { email: payload.email } : {}),
      ...(payload.phone !== undefined ? { phone: payload.phone || null } : {}),
      ...(payload.departmentId !== undefined ? { departmentId: payload.departmentId } : {}),
      ...(payload.designationId !== undefined ? { designationId: payload.designationId } : {}),
      ...(payload.reportingManagerId !== undefined
        ? { reportingManagerId: payload.reportingManagerId }
        : {}),
      ...(payload.dateOfJoining !== undefined ? { dateOfJoining: toDateOnly(payload.dateOfJoining) } : {}),
      ...(payload.employmentType !== undefined ? { employmentType: payload.employmentType } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    };

    return employeesModel.updateById(id, changes, actor);
  }

  async createLogin(id, { roleId, password }, actor) {
    const employee = await this.getEmployeeById(id);

    if (!employee.isActive) {
      throw new ConflictError('Activate the employee before creating a login');
    }
    if (employee.userId) {
      throw new ConflictError('Employee already has a login');
    }

    const user = await this.buildUserData({
      email: employee.email,
      firstName: employee.firstName,
      lastName: employee.lastName,
      roleId,
      password,
      actor,
      linkHint: 'An admin can link this user to the employee',
    });
    await this.assertLoginRoleFitsEmployee(id, (await rolesModel.findById(user.roleId)).code);

    const linked = await employeesModel.createLogin(id, user, actor);
    logger.info('Login created for employee', {
      employeeId: id,
      userId: linked.userId,
      role: linked.user.role.code,
      actorId: actor.id,
    });
    return linked;
  }

  async linkLogin(id, { userId }, actor) {
    const user = await usersModel.findById(userId);
    if (!user) {
      throw new NotFoundError('User not found');
    }
    await this.assertLoginRoleFitsEmployee(id, user.role.code);
    const linked = await employeesModel.linkLogin(id, userId);
    logger.info('User linked to employee', { employeeId: id, userId, actorId: actor.id });
    return linked;
  }

  async deactivateEmployee(id, actor) {
    const employee = await this.getEmployeeById(id);

    if (!employee.isActive) {
      throw new ConflictError('Employee is already inactive');
    }

    if (employee.userId && employee.userId === actor.id) {
      throw new ForbiddenError('You cannot deactivate your own employee record');
    }

    const deactivated = await employeesModel.deactivateWithUser(
      id,
      SESSION_END_REASONS.USER_DEACTIVATED,
      actor
    );

    if (!deactivated) {
      throw new ConflictError('Employee is already inactive');
    }

    return deactivated;
  }
}

module.exports = new EmployeesService();
