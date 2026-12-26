/**
 * Corrections data access.
 * Prisma queries for this module belong here.
 */
class CorrectionsModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new CorrectionsModel();
