const designationsModel = require('../models/designations.model');
const { NotFoundError, ConflictError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');

class DesignationsService {
  /** Pass the designation's own id on update so it does not conflict with itself. */
  async assertUnique({ name, code }, ownId = null) {
    if (code !== undefined) {
      const sameCode = await designationsModel.findByCode(code);
      if (sameCode && sameCode.id !== ownId) {
        throw new ConflictError(`Designation code '${code}' already exists`);
      }
    }

    if (name !== undefined) {
      const sameName = await designationsModel.findByName(name);
      if (sameName && sameName.id !== ownId) {
        throw new ConflictError(`Designation name '${name}' already exists`);
      }
    }
  }

  async createDesignation(payload) {
    await this.assertUnique(payload);

    return designationsModel.create({
      name: payload.name,
      code: payload.code,
      description: payload.description || null,
    });
  }

  async getDesignationById(id) {
    const designation = await designationsModel.findById(id);

    if (!designation) {
      throw new NotFoundError('Designation not found');
    }

    return designation;
  }

  async listDesignations(query = {}) {
    const pagination = getPagination(query);
    const where = {};

    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }

    if (query.search) {
      const search = query.search.replace(/[\\%_]/g, '\\$&');
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
      ];
    }

    const { items, total } = await designationsModel.findMany({
      where,
      skip: pagination.skip,
      take: pagination.take,
      // id breaks ties so rows never repeat or go missing between pages.
      orderBy: [{ [query.sortBy || 'name']: query.sortOrder || 'asc' }, { id: 'asc' }],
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

  async assertCanDeactivate(id) {
    const result = await designationsModel.deactivateIfUnused(id);

    if (result.status === 'missing') {
      throw new NotFoundError('Designation not found');
    }
    if (result.status === 'inactive') {
      throw new ConflictError('Designation is already inactive');
    }
    if (result.status === 'in_use') {
      throw new ConflictError('Designation has active employees and cannot be deactivated');
    }

    return result.designation;
  }

  async updateDesignation(id, payload) {
    const designation = await this.getDesignationById(id);
    await this.assertUnique(payload, id);

    if (payload.isActive === false && designation.isActive) {
      const deactivated = await this.assertCanDeactivate(id);
      const rest = { ...payload };
      delete rest.isActive;
      if (Object.keys(rest).length === 0) {
        return deactivated;
      }
      return designationsModel.updateById(id, {
        ...(rest.name !== undefined ? { name: rest.name } : {}),
        ...(rest.code !== undefined ? { code: rest.code } : {}),
        ...(rest.description !== undefined ? { description: rest.description || null } : {}),
      });
    }

    return designationsModel.updateById(id, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.code !== undefined ? { code: payload.code } : {}),
      ...(payload.description !== undefined ? { description: payload.description || null } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    });
  }

  async deactivateDesignation(id) {
    return this.assertCanDeactivate(id);
  }
}

module.exports = new DesignationsService();
