/**
 * Leaves data access.
 * Prisma queries for this module belong here.
 */
class LeavesModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new LeavesModel();
