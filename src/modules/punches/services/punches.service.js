const punchesModel = require('../models/punches.model');
const punchesConstants = require('../constants/punches.constants');

class PunchesService {
  async getStatus() {
    return punchesModel.getStatus(punchesConstants.MODULE_NAME);
  }
}

module.exports = new PunchesService();
