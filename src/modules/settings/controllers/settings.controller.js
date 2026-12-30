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

  getCurrent = asyncHandler(async (req, res) => {
    const settings = await settingsService.getCurrent();
    return success(res, {
      message: 'Company settings fetched successfully',
      data: settingsView.one(settings),
    });
  });

  updateCurrent = asyncHandler(async (req, res) => {
    const settings = await settingsService.updateCurrent(req.validated.body);
    return success(res, {
      message: 'Company settings updated successfully',
      data: settingsView.one(settings),
    });
  });
}

module.exports = new SettingsController();
