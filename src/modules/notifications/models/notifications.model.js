/**
 * Notifications data access.
 * Prisma queries for this module belong here.
 */
class NotificationsModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new NotificationsModel();
