const correctionsModel = require('../models/corrections.model');
const correctionsConstants = require('../constants/corrections.constants');

class CorrectionsService {
  async getStatus() {
    return correctionsModel.getStatus(correctionsConstants.MODULE_NAME);
  }
}

module.exports = new CorrectionsService();
