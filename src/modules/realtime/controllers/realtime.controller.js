const realtimeService = require('../services/realtime.service');
const realtimeView = require('../views/realtime.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class RealtimeController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await realtimeService.getStatus();
    return success(res, {
      message: 'Realtime module is ready',
      data: realtimeView.status(status),
    });
  });
}

module.exports = new RealtimeController();
