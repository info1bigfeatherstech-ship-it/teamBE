/**
 * Documents data access.
 * Prisma queries for this module belong here.
 */
class DocumentsModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new DocumentsModel();
