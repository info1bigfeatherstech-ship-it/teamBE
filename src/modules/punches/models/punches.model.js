/**
 * Punches data access.
 * Prisma queries for this module belong here.
 */
class PunchesModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new PunchesModel();
