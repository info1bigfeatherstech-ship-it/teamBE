/**
 * Employees data access.
 * Prisma queries for this module belong here.
 */
class EmployeesModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new EmployeesModel();
