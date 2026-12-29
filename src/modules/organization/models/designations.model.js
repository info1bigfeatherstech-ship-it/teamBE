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
    return new ConflictError('Designation name or code already exists');
  }

  return mapPrismaError(error, fallbackMessage);
}

class DesignationsModel {
  get db() {
    return getRequiredPrisma();
  }

  async create(data) {
    try {
      return await this.db.designation.create({ data: withCompanyId(data) });
    } catch (error) {
      throw mapWriteError(error, 'Failed to create designation');
    }
  }

  async findById(id) {
    try {
      return await this.db.designation.findFirst({ where: scopedWhere({ id }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch designation');
    }
  }

  async findByCode(code) {
    try {
      return await this.db.designation.findFirst({ where: scopedWhere({ code }) });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch designation by code');
    }
  }

  async findByName(name) {
    try {
      return await this.db.designation.findFirst({
        where: scopedWhere({ name: { equals: escapeLikePattern(name), mode: 'insensitive' } }),
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch designation by name');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const scoped = scopedWhere(where);
      const [items, total] = await this.db.$transaction([
        this.db.designation.findMany({ where: scoped, skip, take, orderBy }),
        this.db.designation.count({ where: scoped }),
      ]);

      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list designations');
    }
  }

  async updateById(id, data) {
    try {
      const existing = await this.findById(id);
      if (!existing) {
        return null;
      }
      return await this.db.designation.update({ where: { id }, data });
    } catch (error) {
      throw mapWriteError(error, 'Failed to update designation');
    }
  }

  /**
   * Locks the designation, refuses deactivation while active employees use it,
   * and returns the deactivated row. status is missing, inactive, in_use, or ok.
   */
  async deactivateIfUnused(id) {
    try {
      return await this.db.$transaction(async (tx) => {
        const companyId = requireCompanyId();
        const [row] = await tx.$queryRaw`
          SELECT id, is_active AS "isActive" FROM designations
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
          where: { designationId: id, isActive: true },
        });
        if (activeEmployees > 0) {
          return { status: 'in_use' };
        }

        const designation = await tx.designation.update({
          where: { id },
          data: { isActive: false },
        });
        return { status: 'ok', designation };
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to deactivate designation');
    }
  }
}

module.exports = new DesignationsModel();
