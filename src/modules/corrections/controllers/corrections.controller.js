const correctionsService = require('../services/corrections.service');
const correctionsView = require('../views/corrections.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class CorrectionsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await correctionsService.getStatus();
    return success(res, {
      message: 'Corrections module is ready',
      data: correctionsView.status(status),
    });
  });

  add = asyncHandler(async (req, res) => {
    const correction = await correctionsService.addPunch(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Missing punch added successfully',
      data: correctionsView.one(correction),
    });
  });

  ignore = asyncHandler(async (req, res) => {
    const correction = await correctionsService.ignorePunch(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Punch ignored successfully',
      data: correctionsView.one(correction),
    });
  });

  restore = asyncHandler(async (req, res) => {
    const correction = await correctionsService.restorePunch(req.validated.body, req.user);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Punch restored successfully',
      data: correctionsView.one(correction),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await correctionsService.listVisible(req.validated.query, req.user);
    return success(res, {
      message: 'Corrections fetched successfully',
      data: correctionsView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const correction = await correctionsService.getById(req.validated.params.id, req.user);
    return success(res, {
      message: 'Correction fetched successfully',
      data: correctionsView.one(correction),
    });
  });

  listOwn = asyncHandler(async (req, res) => {
    const result = await correctionsService.listOwn(req.user, req.validated.query);
    return success(res, {
      message: 'Your corrections fetched successfully',
      data: correctionsView.many(result.items),
      meta: result.meta,
    });
  });

  getOwnById = asyncHandler(async (req, res) => {
    const correction = await correctionsService.getOwnById(req.user, req.validated.params.id);
    return success(res, {
      message: 'Your correction fetched successfully',
      data: correctionsView.one(correction),
    });
  });
}

module.exports = new CorrectionsController();
