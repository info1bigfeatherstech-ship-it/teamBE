const requestsService = require('../services/correction-requests.service');
const correctionsView = require('../views/corrections.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class CorrectionRequestsController {
  createOwn = asyncHandler(async (req, res) => {
    const request = await requestsService.createOwn(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Correction request submitted successfully',
      data: correctionsView.request(request),
    });
  });

  listOwn = asyncHandler(async (req, res) => {
    const result = await requestsService.listOwn(req.user, req.validated.query);
    return success(res, {
      message: 'Your correction requests fetched successfully',
      data: correctionsView.requests(result.items),
      meta: result.meta,
    });
  });

  getOwnById = asyncHandler(async (req, res) => {
    const request = await requestsService.getOwnById(req.user, req.validated.params.id);
    return success(res, {
      message: 'Your correction request fetched successfully',
      data: correctionsView.request(request),
    });
  });

  cancelOwn = asyncHandler(async (req, res) => {
    const request = await requestsService.cancelOwn(req.validated.params.id, req.user);
    return success(res, {
      message: 'Correction request cancelled successfully',
      data: correctionsView.request(request),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await requestsService.listVisible(req.validated.query, req.user);
    return success(res, {
      message: 'Correction requests fetched successfully',
      data: correctionsView.requests(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const request = await requestsService.getById(req.validated.params.id, req.user);
    return success(res, {
      message: 'Correction request fetched successfully',
      data: correctionsView.request(request),
    });
  });

  approve = asyncHandler(async (req, res) => {
    const request = await requestsService.decide(
      req.validated.params.id,
      { approve: true, note: req.validated.body.note },
      req.user
    );
    return success(res, {
      message: 'Correction request approved successfully',
      data: correctionsView.request(request),
    });
  });

  reject = asyncHandler(async (req, res) => {
    const request = await requestsService.decide(
      req.validated.params.id,
      { approve: false, note: req.validated.body.note },
      req.user
    );
    return success(res, {
      message: 'Correction request rejected successfully',
      data: correctionsView.request(request),
    });
  });
}

module.exports = new CorrectionRequestsController();
