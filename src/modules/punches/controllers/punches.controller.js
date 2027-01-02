const punchesService = require('../services/punches.service');
const punchesView = require('../views/punches.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class PunchesController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await punchesService.getStatus();
    return success(res, {
      message: 'Punches module is ready',
      data: punchesView.status(status),
    });
  });

  create = asyncHandler(async (req, res) => {
    const punch = await punchesService.recordPunch(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Punch recorded successfully',
      data: punchesView.one(punch),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await punchesService.listPunches(req.validated.query, req.user);
    return success(res, {
      message: 'Punches fetched successfully',
      data: punchesView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const punch = await punchesService.getPunchById(req.validated.params.id, req.user);
    return success(res, {
      message: 'Punch fetched successfully',
      data: punchesView.one(punch),
    });
  });
}

module.exports = new PunchesController();
