const usersService = require('../services/users.service');
const usersView = require('../views/users.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class UsersController {
  create = asyncHandler(async (req, res) => {
    const user = await usersService.createUser(req.validated.body);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'User created successfully',
      data: usersView.one(user),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await usersService.listUsers(req.validated.query);
    return success(res, {
      message: 'Users fetched successfully',
      data: usersView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const user = await usersService.getUserById(req.validated.params.id);
    return success(res, {
      message: 'User fetched successfully',
      data: usersView.one(user),
    });
  });

  update = asyncHandler(async (req, res) => {
    const user = await usersService.updateUser(req.validated.params.id, req.validated.body, req.user);
    return success(res, {
      message: 'User updated successfully',
      data: usersView.one(user),
    });
  });

  resetPassword = asyncHandler(async (req, res) => {
    const user = await usersService.resetPassword(
      req.validated.params.id,
      req.validated.body,
      req.user
    );
    return success(res, {
      message: 'Password reset successfully. The user must change it at next login.',
      data: usersView.one(user),
    });
  });

  deactivate = asyncHandler(async (req, res) => {
    const user = await usersService.deactivateUser(req.validated.params.id, req.user);
    return success(res, {
      message: 'User deactivated successfully',
      data: usersView.one(user),
    });
  });
}

module.exports = new UsersController();
