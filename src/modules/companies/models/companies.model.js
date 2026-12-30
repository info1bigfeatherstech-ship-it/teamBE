const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { ConflictError, NotFoundError } = require('../../../common/errors/AppError');
const { DEFAULT_LEAVE_TYPES } = require('../constants/companies.constants');
const { defaultCompanySettings } = require('../../settings/constants/settings.constants');
const { lockEmail } = require('../../../common/utils/email-lock');

class CompaniesModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return { module: moduleName, persistence: 'ready' };
  }

  async findById(id) {
    try {
      return await this.db.company.findUnique({ where: { id } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch company');
    }
  }

  async findByCode(code) {
    try {
      return await this.db.company.findUnique({ where: { code } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch company by code');
    }
  }

  async findMany({ where, skip, take, orderBy }) {
    try {
      const [items, total] = await this.db.$transaction([
        this.db.company.findMany({ where, skip, take, orderBy }),
        this.db.company.count({ where }),
      ]);
      return { items, total };
    } catch (error) {
      throw mapPrismaError(error, 'Failed to list companies');
    }
  }

  /**
   * Creates the company, its default leave types, and the first company admin together.
   * The advisory lock stops two requests from claiming the same company code.
   */
  async createWithAdmin({ company, admin, adminRoleId }) {
    try {
      return await this.db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`company:${company.code}`}, 0))`;

        const existing = await tx.company.findUnique({ where: { code: company.code } });
        if (existing) {
          throw new ConflictError(`Company code '${company.code}' already exists`);
        }

        const created = await tx.company.create({ data: company });
        await lockEmail(tx, admin.email, created.id);

        await tx.leaveType.createMany({
          data: DEFAULT_LEAVE_TYPES.map((leaveType) => ({
            ...leaveType,
            companyId: created.id,
            isActive: true,
          })),
        });

        await tx.companySetting.create({
          data: {
            companyId: created.id,
            ...defaultCompanySettings(),
          },
        });

        const adminUser = await tx.user.create({
          data: {
            ...admin,
            companyId: created.id,
            roleId: adminRoleId,
            isActive: true,
          },
          include: { role: true, company: true },
        });

        return { company: created, admin: adminUser };
      });
    } catch (error) {
      if (error instanceof ConflictError) {
        throw error;
      }
      if (error?.code === 'P2002') {
        throw new ConflictError('Company code or admin email already exists');
      }
      throw mapPrismaError(error, 'Failed to create company');
    }
  }

  async updateById(id, data) {
    try {
      return await this.db.$transaction(async (tx) => {
        const [locked] = await tx.$queryRaw`
          SELECT id FROM companies WHERE id = ${id}::uuid FOR UPDATE
        `;
        if (!locked) {
          throw new NotFoundError('Company not found');
        }
        return tx.company.update({ where: { id }, data });
      });
    } catch (error) {
      if (error instanceof NotFoundError) {
        throw error;
      }
      throw mapPrismaError(error, 'Failed to update company');
    }
  }
}

module.exports = new CompaniesModel();
