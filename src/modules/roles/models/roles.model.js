const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');

class RolesModel {
  get db() {
    return getRequiredPrisma();
  }

  async create(data) {
    try {
      return await this.db.role.create({ data });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to create role');
    }
  }

  async findById(id) {
    try {
      return await this.db.role.findUnique({ where: { id } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch role');
    }
  }

  async findByCode(code) {
    try {
      return await this.db.role.findUnique({ where: { code } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch role by code');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const [items, total] = await this.db.$transaction([
        this.db.role.findMany({ where, skip, take, orderBy }),
        this.db.role.count({ where }),
      ]);

      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list roles');
    }
  }

  async updateById(id, data) {
    try {
      return await this.db.role.update({
        where: { id },
        data,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update role');
    }
  }
}

module.exports = new RolesModel();
