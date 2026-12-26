/**
 * Tasks data access.
 * Prisma queries for this module belong here.
 */
class TasksModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new TasksModel();
