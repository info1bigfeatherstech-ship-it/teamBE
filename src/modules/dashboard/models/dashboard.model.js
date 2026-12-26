/**
 * Dashboard data access.
 * Prisma queries for this module belong here.
 */
class DashboardModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new DashboardModel();
