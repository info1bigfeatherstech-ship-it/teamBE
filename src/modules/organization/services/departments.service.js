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

  async updateDepartment(id, payload) {
    await this.getDepartmentById(id);
    await this.assertUnique(payload, id);

    return departmentsModel.updateById(id, {
      ...(payload.name !== undefined ? { name: payload.name } : {}),
      ...(payload.code !== undefined ? { code: payload.code } : {}),
      ...(payload.description !== undefined ? { description: payload.description || null } : {}),
      ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
    });
  }

  async deactivateDepartment(id) {
    const department = await this.getDepartmentById(id);

    if (!department.isActive) {
      throw new ConflictError('Department is already inactive');
    }

    return departmentsModel.updateById(id, { isActive: false });
  }
}

module.exports = new DepartmentsService();
