const dashboardModel = require('../models/dashboard.model');
const dashboardConstants = require('../constants/dashboard.constants');

class DashboardService {
  async getStatus() {
    return dashboardModel.getStatus(dashboardConstants.MODULE_NAME);
  }
}

module.exports = new DashboardService();
