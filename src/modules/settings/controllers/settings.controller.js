const settingsService = require('../services/settings.service');
const settingsView = require('../views/settings.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class SettingsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await settingsService.getStatus();
    return success(res, {
      message: 'Settings module is ready',
      data: settingsView.status(status),
    });
  });
}

module.exports = new SettingsController();
