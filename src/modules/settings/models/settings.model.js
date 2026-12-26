/**
 * Settings data access.
 * Prisma queries for this module belong here.
 */
class SettingsModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new SettingsModel();
