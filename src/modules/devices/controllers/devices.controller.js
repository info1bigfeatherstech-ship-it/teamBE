const devicesService = require('../services/devices.service');
const devicesView = require('../views/devices.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class DevicesController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await devicesService.getStatus();
    return success(res, {
      message: 'Devices module is ready',
      data: devicesView.status(status),
    });
  });
}

module.exports = new DevicesController();
