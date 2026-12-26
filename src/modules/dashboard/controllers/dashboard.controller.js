const dashboardService = require('../services/dashboard.service');
const dashboardView = require('../views/dashboard.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class DashboardController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await dashboardService.getStatus();
    return success(res, {
      message: 'Dashboard module is ready',
      data: dashboardView.status(status),
    });
  });
}

module.exports = new DashboardController();
