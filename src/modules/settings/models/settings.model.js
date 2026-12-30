const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { scopedWhere, requireCompanyId } = require('../../../common/tenant/context');
const { defaultCompanySettings } = require('../constants/settings.constants');

const settingsInclude = {
  company: { select: { id: true, timezone: true } },
};

class SettingsModel {
  get db() {
    return getRequiredPrisma();
  }

  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'ready',
    };
  }

  async findCurrent() {
    try {
      return await this.db.companySetting.findFirst({
        where: scopedWhere({}),
        include: settingsInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch company settings');
    }
  }

  async findByCompanyId(companyId) {
    try {
      return await this.db.companySetting.findFirst({
        where: { companyId },
        include: settingsInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch company settings');
    }
  }

  async createDefaults(companyId, data = defaultCompanySettings()) {
    try {
      return await this.db.companySetting.create({
        data: { companyId, ...data },
        include: settingsInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to create company settings');
    }
  }

  async updateCurrent({ timezone, ...settings }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const companyId = requireCompanyId();
        const [locked] = await tx.$queryRaw`
          SELECT id FROM company_settings WHERE company_id = ${companyId}::uuid FOR UPDATE
        `;
        if (!locked) {
          return null;
        }

        if (timezone !== undefined) {
          await tx.company.update({
            where: { id: companyId },
            data: { timezone },
          });
        }

        if (Object.keys(settings).length > 0) {
          await tx.companySetting.update({
            where: { id: locked.id },
            data: settings,
          });
        }

        return tx.companySetting.findFirst({
          where: { id: locked.id, companyId },
          include: settingsInclude,
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to update company settings');
    }
  }
}

module.exports = new SettingsModel();
