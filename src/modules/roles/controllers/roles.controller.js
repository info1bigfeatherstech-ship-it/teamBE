const rolesService = require('../services/roles.service');
const rolesView = require('../views/roles.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class RolesController {
  create = asyncHandler(async (req, res) => {
    const role = await rolesService.createRole(req.validated.body);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Role created successfully',
      data: rolesView.one(role),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await rolesService.listRoles(req.validated.query, req.user);
    return success(res, {
      message: 'Roles fetched successfully',
      data: rolesView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const role = await rolesService.getVisibleRoleById(req.validated.params.id, req.user);
    return success(res, {
      message: 'Role fetched successfully',
      data: rolesView.one(role),
    });
  });

  update = asyncHandler(async (req, res) => {
    const role = await rolesService.updateRole(req.validated.params.id, req.validated.body);
    return success(res, {
      message: 'Role updated successfully',
      data: rolesView.one(role),
    });
  });

  deactivate = asyncHandler(async (req, res) => {
    const role = await rolesService.deactivateRole(req.validated.params.id);
    return success(res, {
      message: 'Role deactivated successfully',
      data: rolesView.one(role),
    });
  });
}

module.exports = new RolesController();
