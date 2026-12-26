const settingsModel = require('../models/settings.model');
const settingsConstants = require('../constants/settings.constants');

class SettingsService {
  async getStatus() {
    return settingsModel.getStatus(settingsConstants.MODULE_NAME);
  }
}

module.exports = new SettingsService();
