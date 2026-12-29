const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { ConflictError } = require('../../../common/errors/AppError');
const { scopedWhere, withCompanyId, requireCompanyId } = require('../../../common/tenant/context');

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
      return await this.db.department.create({ data: withCompanyId(data) });
    } catch (error) {
      throw mapWriteError(error, 'Failed to create department');
    }
  }

  async findById(id) {
    try {
      return await this.db.department.findFirst({ where: scopedWhere({ id }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department');
    }
  }

  async findByCode(code) {
    try {
      return await this.db.department.findFirst({ where: scopedWhere({ code }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department by code');
    }
  }

  async findByName(name) {
    try {
      return await this.db.department.findFirst({
        where: scopedWhere({ name: { equals: escapeLikePattern(name), mode: 'insensitive' } }),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch department by name');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.department.findMany({ where: scoped, skip, take, orderBy }),
        this.db.department.count({ where: scoped }),
      ]);

      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list departments');
    }
  }

  async updateById(id, data) {
    try {
      const existing = await this.findById(id);
      if (!existing) {
        return null;
      }
      return await this.db.department.update({ where: { id }, data });
    } catch (error) {
      throw mapWriteError(error, 'Failed to update department');
    }
  }

  /**
   * Locks the department, refuses deactivation while active employees belong to it,
   * and returns the deactivated row. status is missing, inactive, in_use, or ok.
   */
  async deactivateIfUnused(id) {
    try {
      return await this.db.$transaction(async (tx) => {
        const companyId = requireCompanyId();
        const [row] = await tx.$queryRaw`
          SELECT id, is_active AS "isActive" FROM departments
          WHERE id = ${id}::uuid AND company_id = ${companyId}::uuid
          FOR UPDATE
        `;

        if (!row) {
          return { status: 'missing' };
        }
        if (!row.isActive) {
          return { status: 'inactive' };
        }

        const activeEmployees = await tx.employee.count({
          where: { departmentId: id, isActive: true },
        });
        if (activeEmployees > 0) {
          return { status: 'in_use' };
        }

        const department = await tx.department.update({
          where: { id },
          data: { isActive: false },
        });
        return { status: 'ok', department };
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to deactivate department');
    }
  }
}

module.exports = new DepartmentsModel();
