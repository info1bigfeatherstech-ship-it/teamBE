const shiftsModel = require('../models/shifts.model');
const shiftsConstants = require('../constants/shifts.constants');

class ShiftsService {
  async getStatus() {
    return shiftsModel.getStatus(shiftsConstants.MODULE_NAME);
  }
}

module.exports = new ShiftsService();
