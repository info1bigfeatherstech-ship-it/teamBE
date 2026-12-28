const designationsService = require('../services/designations.service');
const designationsView = require('../views/designations.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class DesignationsController {
  create = asyncHandler(async (req, res) => {
    const designation = await designationsService.createDesignation(req.validated.body);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Designation created successfully',
      data: designationsView.one(designation),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await designationsService.listDesignations(req.validated.query);
    return success(res, {
      message: 'Designations fetched successfully',
      data: designationsView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const designation = await designationsService.getDesignationById(req.validated.params.id);
    return success(res, {
      message: 'Designation fetched successfully',
      data: designationsView.one(designation),
    });
  });

  update = asyncHandler(async (req, res) => {
    const designation = await designationsService.updateDesignation(
      req.validated.params.id,
      req.validated.body
    );
    return success(res, {
      message: 'Designation updated successfully',
      data: designationsView.one(designation),
    });
  });

  deactivate = asyncHandler(async (req, res) => {
    const designation = await designationsService.deactivateDesignation(req.validated.params.id);
    return success(res, {
      message: 'Designation deactivated successfully',
      data: designationsView.one(designation),
    });
  });
}

module.exports = new DesignationsController();
