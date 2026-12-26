const leavesService = require('../services/leaves.service');
const leavesView = require('../views/leaves.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class LeavesController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await leavesService.getStatus();
    return success(res, {
      message: 'Leaves module is ready',
      data: leavesView.status(status),
    });
  });
}

module.exports = new LeavesController();
