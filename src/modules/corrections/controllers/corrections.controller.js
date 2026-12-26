const correctionsService = require('../services/corrections.service');
const correctionsView = require('../views/corrections.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class CorrectionsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await correctionsService.getStatus();
    return success(res, {
      message: 'Corrections module is ready',
      data: correctionsView.status(status),
    });
  });
}

module.exports = new CorrectionsController();
