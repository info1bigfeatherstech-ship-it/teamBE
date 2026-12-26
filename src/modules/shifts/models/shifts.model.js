/**
 * Shifts data access.
 * Prisma queries for this module belong here.
 */
class ShiftsModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new ShiftsModel();
