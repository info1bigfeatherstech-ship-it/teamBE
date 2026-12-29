const rolesModel = require('../models/roles.model');
const { NotFoundError, ConflictError, ForbiddenError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const { manageableRoleCodes, canManageRole } = require('../utils/role-policy');
const { SYSTEM_ROLE_CODES } = require('../constants/roles.constants');

class RolesService {
  async createRole(payload) {
    if (payload.code === SYSTEM_ROLE_CODES.PLATFORM_ADMIN) {
      throw new ForbiddenError('PLATFORM_ADMIN cannot be created as a company role');
    }

    const existing = await rolesModel.findByCode(payload.code);

    if (existing) {
      throw new ConflictError(`Role code '${payload.code}' already exists`);
    }

    return rolesModel.create({
      name: payload.name,
      code: payload.code,
      description: payload.description || null,
      isSystem: false,
      isActive: true,
    });
  }

  async getRoleById(id) {
    const role = await rolesModel.findById(id);

    if (!role) {
      throw new NotFoundError('Role not found');
    }

    return role;
  }

  async getVisibleRoleById(id, actor) {
    const role = await this.getRoleById(id);
    if (!canManageRole(actor, role.code)) {
      throw new NotFoundError('Role not found');
    }
    return role;
  }

  async listRoles(query = {}, actor) {
    const pagination = getPagination(query);
    const where = {};

    const allowed = manageableRoleCodes(actor);
    if (allowed !== null) {
      where.code = { in: allowed };
    } else {
      where.code = { not: SYSTEM_ROLE_CODES.PLATFORM_ADMIN };
    }

    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { code: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const sortBy = query.sortBy || 'createdAt';
    const sortOrder = query.sortOrder || 'desc';

    const { items, total } = await rolesModel.findMany({
      where,
      skip: pagination.skip,
      take: pagination.take,
      orderBy: { [sortBy]: sortOrder },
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

  async updateRole(id, payload) {
    const role = await this.getRoleById(id);

    if (role.code === SYSTEM_ROLE_CODES.PLATFORM_ADMIN) {
      throw new NotFoundError('Role not found');
    }

    if (role.isSystem && payload.code && payload.code !== role.code) {
      throw new ForbiddenError('System role code cannot be changed');
    }

    if (role.isSystem && payload.isActive === false) {
      throw new ForbiddenError('System roles cannot be deactivated');
    }

    if (payload.code === SYSTEM_ROLE_CODES.PLATFORM_ADMIN) {
      throw new ForbiddenError('PLATFORM_ADMIN cannot be used as a company role');
    }

    if (payload.code && payload.code !== role.code) {
      const existing = await rolesModel.findByCode(payload.code);
      if (existing) {
        throw new ConflictError(`Role code '${payload.code}' already exists`);
      }
    }

    return rolesModel.updateById(id, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.code !== undefined ? { code: payload.code } : {}),
      ...(payload.description !== undefined ? { description: payload.description } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    });
  }

  async deactivateRole(id) {
    const role = await this.getRoleById(id);

    if (role.code === SYSTEM_ROLE_CODES.PLATFORM_ADMIN) {
      throw new NotFoundError('Role not found');
    }

    if (role.isSystem) {
      throw new ForbiddenError('System roles cannot be deactivated');
    }

    if (!role.isActive) {
      throw new ConflictError('Role is already inactive');
    }

    return rolesModel.updateById(id, { isActive: false });
  }
}

module.exports = new RolesService();
