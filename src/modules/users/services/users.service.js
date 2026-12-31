const usersModel = require('../models/users.model');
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
const employeesService = require('../../employees/services/employees.service');

class UsersService {
  /** A password chosen by an admin is temporary: it expires and must be replaced at login. */
  async buildTemporaryPassword(plainPassword) {
    return {
      passwordHash: await hashPassword(plainPassword),
      mustChangePassword: true,
      temporaryPasswordExpiresAt: new Date(Date.now() + env.auth.temporaryPasswordLifetimeMs),
    };
  }

  async assertAssignableRole(roleId) {
    const role = await rolesModel.findById(roleId);

    if (!role) {
      throw new NotFoundError('Role not found');
    }

    if (!role.isActive) {
      throw new ForbiddenError('Cannot assign an inactive role');
    }

    if (role.code === SYSTEM_ROLE_CODES.PLATFORM_ADMIN) {
      throw new ForbiddenError('PLATFORM_ADMIN cannot be assigned inside a company');
    }

    return role;
  }

  async createUser(payload) {
    const existing = await usersModel.findByEmail(payload.email);

    if (existing) {
      throw new ConflictError(`User email '${payload.email}' already exists`);
    }

    await this.assertAssignableRole(payload.roleId);

    return usersModel.create({
      email: payload.email,
      ...(await this.buildTemporaryPassword(payload.password)),
      firstName: payload.firstName,
      lastName: payload.lastName,
      roleId: payload.roleId,
      isActive: true,
    });
  }

  async getUserById(id) {
    const user = await usersModel.findById(id);

    if (!user) {
      throw new NotFoundError('User not found');
    }

    return user;
  }

  async listUsers(query = {}) {
    const pagination = getPagination(query);
    const where = {};

    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }

    if (query.roleId) {
      where.roleId = query.roleId;
    }

    if (typeof query.linked === 'boolean') {
      where.employee = query.linked ? { isNot: null } : { is: null };
    }

    if (query.search) {
      where.OR = [
        { email: { contains: query.search, mode: 'insensitive' } },
        { firstName: { contains: query.search, mode: 'insensitive' } },
        { lastName: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const { items, total } = await usersModel.findMany({
      where,
      skip: pagination.skip,
      take: pagination.take,
      orderBy: { [query.sortBy || 'createdAt']: query.sortOrder || 'desc' },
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

  async updateUser(id, payload, actor) {
    const user = await this.getUserById(id);

    if (payload.roleId) {
      const nextRole = await this.assertAssignableRole(payload.roleId);

      if (payload.roleId !== user.roleId) {
        await this.assertNotLastAdmin(user, 'The role of the last active admin cannot be changed');
        if (user.employee) {
          await employeesService.assertLoginRoleFitsEmployee(user.employee.id, nextRole.code);
        }
      }
    }

    const isDeactivating = payload.isActive === false && user.isActive;

    if (isDeactivating) {
      await this.assertCanDeactivate(user, actor);
    }

    const changes = {
      ...(payload.email !== undefined ? { email: payload.email } : {}),
      ...(payload.firstName !== undefined ? { firstName: payload.firstName } : {}),
      ...(payload.lastName !== undefined ? { lastName: payload.lastName } : {}),
      ...(payload.roleId !== undefined ? { roleId: payload.roleId } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    };

    return usersModel.updateAccount(
      id,
      changes,
      isDeactivating ? SESSION_END_REASONS.USER_DEACTIVATED : null
    );
  }

  async resetPassword(id, { temporaryPassword }, actor) {
    if (actor.id === id) {
      throw new ForbiddenError('Use change password to update your own password');
    }

    const user = await this.getUserById(id);

    if (!user.isActive) {
      throw new ConflictError('Activate the user before resetting the password');
    }

    const updated = await usersModel.updateByIdAndEndSessions(
      id,
      {
        ...(await this.buildTemporaryPassword(temporaryPassword)),
        passwordChangedAt: new Date(),
        failedLoginAttempts: 0,
        lockedUntil: null,
      },
      SESSION_END_REASONS.PASSWORD_RESET
    );

    logger.info('Password reset by admin', { userId: id, actorId: actor.id });
    return updated;
  }

  async deactivateUser(id, actor) {
    const user = await this.getUserById(id);

    if (!user.isActive) {
      throw new ConflictError('User is already inactive');
    }

    await this.assertCanDeactivate(user, actor);
    return usersModel.updateByIdAndEndSessions(
      id,
      { isActive: false },
      SESSION_END_REASONS.USER_DEACTIVATED
    );
  }

  async assertCanDeactivate(user, actor) {
    if (actor?.id === user.id) {
      throw new ForbiddenError('You cannot deactivate your own account');
    }

    await this.assertNotLastAdmin(user, 'The last active admin cannot be deactivated');
  }

  async assertNotLastAdmin(user, message) {
    if (!user.isActive || user.role?.code !== SYSTEM_ROLE_CODES.ADMIN) {
      return;
    }

    const activeAdmins = await usersModel.countActiveAdmins(user.roleId);

    if (activeAdmins <= 1) {
      throw new ForbiddenError(message);
    }
  }
}

module.exports = new UsersService();
