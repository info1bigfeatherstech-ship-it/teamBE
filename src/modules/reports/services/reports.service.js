const reportsModel = require('../models/reports.model');
const reportsConstants = require('../constants/reports.constants');

class ReportsService {
  async getStatus() {
    return reportsModel.getStatus(reportsConstants.MODULE_NAME);
  }
}

module.exports = new ReportsService();
