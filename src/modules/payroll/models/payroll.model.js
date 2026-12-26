/**
 * Payroll data access.
 * Prisma queries for this module belong here.
 */
class PayrollModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new PayrollModel();
