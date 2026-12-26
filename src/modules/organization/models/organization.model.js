/**
 * Organization data access.
 * Prisma queries for this module belong here.
 */
class OrganizationModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new OrganizationModel();
