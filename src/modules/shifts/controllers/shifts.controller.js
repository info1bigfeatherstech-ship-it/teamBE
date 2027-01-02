const shiftsService = require('../services/shifts.service');
const shiftsView = require('../views/shifts.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

class ShiftsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await shiftsService.getStatus();
    return success(res, {
      message: 'Shifts module is ready',
      data: shiftsView.status(status),
    });
  });

  create = asyncHandler(async (req, res) => {
    const shift = await shiftsService.createShift(req.validated.body);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Shift created successfully',
      data: shiftsView.one(shift),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await shiftsService.listShifts(req.validated.query);
    return success(res, {
      message: 'Shifts fetched successfully',
      data: shiftsView.many(result.items),
      meta: result.meta,
    });
  });

  getById = asyncHandler(async (req, res) => {
    const shift = await shiftsService.getShiftById(req.validated.params.id);
    return success(res, {
      message: 'Shift fetched successfully',
      data: shiftsView.one(shift),
    });
  });

  update = asyncHandler(async (req, res) => {
    const shift = await shiftsService.updateShift(req.validated.params.id, req.validated.body);
    return success(res, {
      message: 'Shift updated successfully',
      data: shiftsView.one(shift),
    });
  });

  deactivate = asyncHandler(async (req, res) => {
    const shift = await shiftsService.deactivateShift(req.validated.params.id);
    return success(res, {
      message: 'Shift deactivated successfully',
      data: shiftsView.one(shift),
    });
  });

  assign = asyncHandler(async (req, res) => {
    const assignment = await shiftsService.assignShift(req.validated.body);
    return success(res, {
      statusCode: HTTP_STATUS.CREATED,
      message: 'Shift assigned successfully',
      data: shiftsView.assignment(assignment),
    });
  });

  listAssignments = asyncHandler(async (req, res) => {
    const result = await shiftsService.listAssignments(req.validated.query, req.user);
    return success(res, {
      message: 'Shift assignments fetched successfully',
      data: shiftsView.assignments(result.items),
      meta: result.meta,
    });
  });

  current = asyncHandler(async (req, res) => {
    const result = await shiftsService.getShiftForEmployee(
      req.validated.params.employeeId,
      req.validated.query.date,
      req.user
    );
    return success(res, {
      message: 'Employee shift fetched successfully',
      data: shiftsView.current(result),
    });
  });
}

module.exports = new ShiftsController();
