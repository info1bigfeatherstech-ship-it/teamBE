const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { ConflictError } = require('../../../common/errors/AppError');

/** Case-insensitive equality runs as ILIKE, where % and _ would match other names. */
function escapeLikePattern(value) {
  return value.replace(/[\\%_]/g, '\\$&');
}

/** Two requests can both pass the service's duplicate check; the unique indexes stop the second. */
function mapWriteError(error, fallbackMessage) {
  if (error?.code === 'P2002') {
    return new ConflictError('Department name or code already exists');
  }

  return mapPrismaError(error, fallbackMessage);
}

class DepartmentsModel {
  get db() {
    return getRequiredPrisma();
  }

  async create(data) {
    try {
      return await this.db.department.create({ data });
    } catch (error) {
      throw mapWriteError(error, 'Failed to create department');
    }
  }

  async findById(id) {
    try {
      return await this.db.department.findUnique({ where: { id } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department');
    }
  }

  async findByCode(code) {
    try {
      return await this.db.department.findUnique({ where: { code } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department by code');
    }
  }

  async findByName(name) {
    try {
      return await this.db.department.findFirst({
        where: { name: { equals: escapeLikePattern(name), mode: 'insensitive' } },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department by name');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const [items, total] = await this.db.$transaction([
        this.db.department.findMany({ where, skip, take, orderBy }),
        this.db.department.count({ where }),
      ]);

      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list departments');
    }
  }

  async updateById(id, data) {
    try {
      return await this.db.department.update({ where: { id }, data });
    } catch (error) {
      throw mapWriteError(error, 'Failed to update department');
    }
  }
}

module.exports = new DepartmentsModel();
