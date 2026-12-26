/**
 * Devices data access.
 * Prisma queries for this module belong here.
 */
class DevicesModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new DevicesModel();
