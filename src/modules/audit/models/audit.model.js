/**
 * Audit data access.
 * Prisma queries for this module belong here.
 */
class AuditModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new AuditModel();
