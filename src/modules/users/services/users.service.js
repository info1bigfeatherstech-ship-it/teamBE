const usersModel = require('../models/users.model');
const rolesModel = require('../../roles/models/roles.model');
const { hashPassword } = require('../../../common/security/password');
const {
  NotFoundError,
  ConflictError,
  ForbiddenError,
} = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const { SYSTEM_ROLE_CODES } = require('../../roles/constants/roles.constants');

class UsersService {
  async assertAssignableRole(roleId) {
    const role = await rolesModel.findById(roleId);

    if (!role) {
      throw new NotFoundError('Role not found');
    }

    if (!role.isActive) {
      throw new ForbiddenError('Cannot assign an inactive role');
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
      passwordHash: await hashPassword(payload.password),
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

    if (payload.email && payload.email !== user.email) {
      const existing = await usersModel.findByEmail(payload.email);
      if (existing) {
        throw new ConflictError(`User email '${payload.email}' already exists`);
      }
    }

    if (payload.roleId) {
      await this.assertAssignableRole(payload.roleId);
    }

    if (payload.isActive === false) {
      await this.assertCanDeactivate(user, actor);
    }

    return usersModel.updateById(id, {
      ...(payload.email !== undefined ? { email: payload.email } : {}),
      ...(payload.firstName !== undefined ? { firstName: payload.firstName } : {}),
      ...(payload.lastName !== undefined ? { lastName: payload.lastName } : {}),
      ...(payload.roleId !== undefined ? { roleId: payload.roleId } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    });
  }

  async deactivateUser(id, actor) {
    const user = await this.getUserById(id);

    if (!user.isActive) {
      throw new ConflictError('User is already inactive');
    }

    await this.assertCanDeactivate(user, actor);
    return usersModel.updateById(id, { isActive: false });
  }

  async assertCanDeactivate(user, actor) {
    if (actor?.id === user.id) {
      throw new ForbiddenError('You cannot deactivate your own account');
    }

    if (user.role?.code === SYSTEM_ROLE_CODES.ADMIN) {
      const activeAdmins = await usersModel.countActiveAdmins(user.roleId);
      if (activeAdmins <= 1) {
        throw new ForbiddenError('The last active admin cannot be deactivated');
      }
    }
  }
}

module.exports = new UsersService();
