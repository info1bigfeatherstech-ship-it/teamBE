const departmentsModel = require('../models/departments.model');
const { NotFoundError, ConflictError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');

class DepartmentsService {
  /** Pass the department's own id on update so it does not conflict with itself. */
  async assertUnique({ name, code }, ownId = null) {
    if (code !== undefined) {
      const sameCode = await departmentsModel.findByCode(code);
      if (sameCode && sameCode.id !== ownId) {
        throw new ConflictError(`Department code '${code}' already exists`);
      }
    }

    if (name !== undefined) {
      const sameName = await departmentsModel.findByName(name);
      if (sameName && sameName.id !== ownId) {
        throw new ConflictError(`Department name '${name}' already exists`);
      }
    }
  }

  async createDepartment(payload) {
    await this.assertUnique(payload);

    return departmentsModel.create({
      name: payload.name,
      code: payload.code,
      description: payload.description || null,
    });
  }

  async getDepartmentById(id) {
    const department = await departmentsModel.findById(id);

    if (!department) {
      throw new NotFoundError('Department not found');
    }

    return department;
  }

  async listDepartments(query = {}) {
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

    const { items, total } = await departmentsModel.findMany({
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
    const result = await departmentsModel.deactivateIfUnused(id);

    if (result.status === 'missing') {
      throw new NotFoundError('Department not found');
    }
    if (result.status === 'inactive') {
      throw new ConflictError('Department is already inactive');
    }
    if (result.status === 'in_use') {
      throw new ConflictError('Department has active employees and cannot be deactivated');
    }

    return result.department;
  }

  async updateDepartment(id, payload) {
    const department = await this.getDepartmentById(id);
    await this.assertUnique(payload, id);

    if (payload.isActive === false && department.isActive) {
      const deactivated = await this.assertCanDeactivate(id);
      const rest = { ...payload };
      delete rest.isActive;
      if (Object.keys(rest).length === 0) {
        return deactivated;
      }
      return departmentsModel.updateById(id, {
        ...(rest.name !== undefined ? { name: rest.name } : {}),
        ...(rest.code !== undefined ? { code: rest.code } : {}),
        ...(rest.description !== undefined ? { description: rest.description || null } : {}),
      });
    }

    return departmentsModel.updateById(id, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.code !== undefined ? { code: payload.code } : {}),
      ...(payload.description !== undefined ? { description: payload.description || null } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    });
  }

  async deactivateDepartment(id) {
    return this.assertCanDeactivate(id);
  }
}

module.exports = new DepartmentsService();
