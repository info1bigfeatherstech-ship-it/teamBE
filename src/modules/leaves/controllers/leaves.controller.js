const leavesService = require('../services/leaves.service');
const leavesView = require('../views/leaves.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class LeavesController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await leavesService.getStatus();
    return success(res, { message: 'Leaves module is ready', data: leavesView.status(status) });
  });

  createType = asyncHandler(async (req, res) => {
    const type = await leavesService.createType(req.validated.body);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Leave type created successfully',
      data: leavesView.type(type),
    });
  });

  listTypes = asyncHandler(async (req, res) => {
    const result = await leavesService.listTypes(req.validated.query);
    return success(res, {
      message: 'Leave types fetched successfully',
      data: leavesView.types(result.items),
      meta: result.meta,
    });
  });

  getType = asyncHandler(async (req, res) => {
    const type = await leavesService.getTypeById(req.validated.params.id);
    return success(res, { message: 'Leave type fetched successfully', data: leavesView.type(type) });
  });

  updateType = asyncHandler(async (req, res) => {
    const type = await leavesService.updateType(req.validated.params.id, req.validated.body);
    return success(res, { message: 'Leave type updated successfully', data: leavesView.type(type) });
  });

  deactivateType = asyncHandler(async (req, res) => {
    const type = await leavesService.deactivateType(req.validated.params.id);
    return success(res, { message: 'Leave type deactivated successfully', data: leavesView.type(type) });
  });

  getBalances = asyncHandler(async (req, res) => {
    const result = await leavesService.getVisibleBalances(req.validated.query.employeeId, req.validated.query.year, req.user);
    return success(res, { message: 'Leave balances fetched successfully', data: leavesView.balances(result) });
  });

  setBalance = asyncHandler(async (req, res) => {
    const balance = await leavesService.setBalance(req.validated.body);
    return success(res, { message: 'Leave balance saved successfully', data: leavesView.balance(balance) });
  });

  createRequest = asyncHandler(async (req, res) => {
    const request = await leavesService.createRequest(req.validated.body, req.user, req.validated.body.employeeId);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Leave request created successfully',
      data: leavesView.request(request),
    });
  });

  createOwn = asyncHandler(async (req, res) => {
    const employee = await leavesService.requireOwnEmployee(req.user);
    const request = await leavesService.createRequest(req.validated.body, req.user, employee.id);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Leave request created successfully',
      data: leavesView.request(request),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await leavesService.listVisible(req.validated.query, req.user);
    return success(res, {
      message: 'Leave requests fetched successfully',
      data: leavesView.requests(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const request = await leavesService.getVisibleRequest(req.validated.params.id, req.user);
    return success(res, { message: 'Leave request fetched successfully', data: leavesView.request(request) });
  });

  listOwn = asyncHandler(async (req, res) => {
    const result = await leavesService.listOwn(req.user, req.validated.query);
    return success(res, {
      message: 'Your leave requests fetched successfully',
      data: leavesView.requests(result.items),
      meta: result.meta,
    });
  });

  getOwnById = asyncHandler(async (req, res) => {
    const request = await leavesService.getOwnById(req.user, req.validated.params.id);
    return success(res, { message: 'Your leave request fetched successfully', data: leavesView.request(request) });
  });

  ownBalances = asyncHandler(async (req, res) => {
    const result = await leavesService.ownBalances(req.user, req.validated.query.year);
    return success(res, { message: 'Your leave balances fetched successfully', data: leavesView.balances(result) });
  });

  approve = asyncHandler(async (req, res) => {
    const request = await leavesService.decide(req.validated.params.id, { approve: true, note: req.validated.body.note }, req.user);
    return success(res, { message: 'Leave request approved successfully', data: leavesView.request(request) });
  });

  reject = asyncHandler(async (req, res) => {
    const request = await leavesService.decide(req.validated.params.id, { approve: false, note: req.validated.body.note }, req.user);
    return success(res, { message: 'Leave request rejected successfully', data: leavesView.request(request) });
  });

  cancel = asyncHandler(async (req, res) => {
    const request = await leavesService.cancel(req.validated.params.id, req.user);
    return success(res, { message: 'Leave request cancelled successfully', data: leavesView.request(request) });
  });

  cancelOwn = asyncHandler(async (req, res) => {
    const request = await leavesService.cancel(req.validated.params.id, req.user, { ownOnly: true });
    return success(res, { message: 'Leave request cancelled successfully', data: leavesView.request(request) });
  });
}

module.exports = new LeavesController();
