/**
 * Realtime data access.
 * Prisma queries for this module belong here.
 */
class RealtimeModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new RealtimeModel();
