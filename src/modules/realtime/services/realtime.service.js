const realtimeModel = require('../models/realtime.model');
const realtimeConstants = require('../constants/realtime.constants');

class RealtimeService {
  async getStatus() {
    return realtimeModel.getStatus(realtimeConstants.MODULE_NAME);
  }
}

module.exports = new RealtimeService();
