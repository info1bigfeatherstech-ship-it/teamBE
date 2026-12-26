const shiftsService = require('../services/shifts.service');
const shiftsView = require('../views/shifts.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class ShiftsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await shiftsService.getStatus();
    return success(res, {
      message: 'Shifts module is ready',
      data: shiftsView.status(status),
    });
  });
}

module.exports = new ShiftsController();
