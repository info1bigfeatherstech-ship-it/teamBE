const reportsService = require('../services/reports.service');
const reportsView = require('../views/reports.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class ReportsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await reportsService.getStatus();
    return success(res, {
      message: 'Reports module is ready',
      data: reportsView.status(status),
    });
  });
}

module.exports = new ReportsController();
