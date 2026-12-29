const monthsService = require('../services/months.service');
const monthsView = require('../views/months.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class MonthsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await monthsService.getStatus();
    return success(res, { message: 'Months module is ready', data: monthsView.status(status) });
  });

  list = asyncHandler(async (req, res) => {
    const items = await monthsService.list(req.validated.query);
    return success(res, { message: 'Attendance months fetched successfully', data: monthsView.many(items) });
  });

  getByMonth = asyncHandler(async (req, res) => {
    const month = await monthsService.getByMonth(req.validated.params.month);
    return success(res, { message: 'Attendance month fetched successfully', data: monthsView.one(month) });
  });

  close = asyncHandler(async (req, res) => {
    const month = await monthsService.close(req.validated.params.month, req.validated.body, req.user);
    return success(res, { message: 'Attendance month closed successfully', data: monthsView.one(month) });
  });

  reopen = asyncHandler(async (req, res) => {
    const month = await monthsService.reopen(req.validated.params.month, req.validated.body, req.user);
    return success(res, { message: 'Attendance month reopened successfully', data: monthsView.one(month) });
  });
}

module.exports = new MonthsController();
