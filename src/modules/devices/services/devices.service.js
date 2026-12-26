const devicesModel = require('../models/devices.model');
const devicesConstants = require('../constants/devices.constants');

class DevicesService {
  async getStatus() {
    return devicesModel.getStatus(devicesConstants.MODULE_NAME);
  }
}

module.exports = new DevicesService();
