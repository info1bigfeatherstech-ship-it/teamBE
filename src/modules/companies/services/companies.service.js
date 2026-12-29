const companiesModel = require('../models/companies.model');
const rolesModel = require('../../roles/models/roles.model');
const companiesConstants = require('../constants/companies.constants');
const { hashPassword } = require('../../../common/security/password');
const { NotFoundError, ConflictError, ForbiddenError, ValidationError } = require('../../../common/errors/AppError');
const env = require('../../../config/env');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const { SYSTEM_ROLE_CODES } = require('../../roles/constants/roles.constants');
const { runWithRlsBypass } = require('../../../common/tenant/context');

function isValidTimezone(timezone) {
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

class CompaniesService {
  async getStatus() {
    return companiesModel.getStatus(companiesConstants.MODULE_NAME);
  }

  async getCompanyById(id) {
    const company = await runWithRlsBypass(() => companiesModel.findById(id));
    if (!company) {
      throw new NotFoundError('Company not found');
    }
    return company;
  }

  async getMyCompany(actor) {
    if (!actor?.companyId) {
      throw new ForbiddenError('This action is only available inside a company login');
    }
    const company = await companiesModel.findById(actor.companyId);
    if (!company) {
      throw new NotFoundError('Company not found');
    }
    return company;
  }

  async listCompanies(query = {}) {
    const pagination = getPagination(query);
    const where = {};

    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }

    if (query.search) {
      where.OR = [
        { name: { contains: query.search, mode: 'insensitive' } },
        { code: { contains: query.search, mode: 'insensitive' } },
      ];
    }

    const { items, total } = await runWithRlsBypass(() =>
      companiesModel.findMany({
        where,
        skip: pagination.skip,
        take: pagination.take,
        orderBy: [{ [query.sortBy || 'name']: query.sortOrder || 'asc' }, { id: 'asc' }],
      })
    );

    return {
      items,
      meta: getPaginationMeta({
        page: pagination.page,
        pageSize: pagination.pageSize,
        total,
      }),
    };
  }

  async createCompany(payload) {
    const timezone = payload.timezone || companiesConstants.DEFAULT_TIMEZONE;
    if (!isValidTimezone(timezone)) {
      throw new ValidationError('Validation failed', {
        formErrors: [],
        fieldErrors: { timezone: [`Timezone '${timezone}' is not valid`] },
      });
    }

    const adminRole = await rolesModel.findByCode(SYSTEM_ROLE_CODES.ADMIN);
    if (!adminRole || !adminRole.isActive) {
      throw new ConflictError('Default ADMIN role is not available');
    }

    const existing = await runWithRlsBypass(() => companiesModel.findByCode(payload.code));
    if (existing) {
      throw new ConflictError(`Company code '${payload.code}' already exists`);
    }

    const passwordHash = await hashPassword(payload.admin.password);
    return runWithRlsBypass(() =>
      companiesModel.createWithAdmin({
        company: {
          name: payload.name,
          code: payload.code,
          timezone,
          isActive: true,
        },
        admin: {
          email: payload.admin.email,
          firstName: payload.admin.firstName,
          lastName: payload.admin.lastName,
          passwordHash,
          mustChangePassword: true,
          temporaryPasswordExpiresAt: new Date(Date.now() + env.auth.temporaryPasswordLifetimeMs),
        },
        adminRoleId: adminRole.id,
      })
    );
  }

  async updateCompany(id, payload) {
    const company = await this.getCompanyById(id);

    if (payload.timezone !== undefined && !isValidTimezone(payload.timezone)) {
      throw new ValidationError('Validation failed', {
        formErrors: [],
        fieldErrors: { timezone: [`Timezone '${payload.timezone}' is not valid`] },
      });
    }

    return runWithRlsBypass(() =>
      companiesModel.updateById(id, {
        ...(payload.name !== undefined ? { name: payload.name } : {}),
        ...(payload.timezone !== undefined ? { timezone: payload.timezone } : {}),
        ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
      })
    );
  }
}

module.exports = new CompaniesService();
