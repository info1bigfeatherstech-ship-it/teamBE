const punchesService = require('../services/punches.service');
const punchesView = require('../views/punches.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class PunchesController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await punchesService.getStatus();
    return success(res, {
      message: 'Punches module is ready',
      data: punchesView.status(status),
    });
  });
}

module.exports = new PunchesController();
