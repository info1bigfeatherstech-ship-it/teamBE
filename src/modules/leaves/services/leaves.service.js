const leavesModel = require('../models/leaves.model');
const leavesConstants = require('../constants/leaves.constants');

class LeavesService {
  async getStatus() {
    return leavesModel.getStatus(leavesConstants.MODULE_NAME);
  }
}

module.exports = new LeavesService();
