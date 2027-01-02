const attendanceService = require('../services/attendance.service');
const attendanceView = require('../views/attendance.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class AttendanceController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await attendanceService.getStatus();
    return success(res, {
      message: 'Attendance module is ready',
      data: attendanceView.status(status),
    });
  });

  calculate = asyncHandler(async (req, res) => {
    const result = await attendanceService.calculate(req.validated.body, undefined, req.user);
    return success(res, {
      message: result.failedEmployeeIds.length
        ? 'Attendance calculated with some failures'
        : 'Attendance calculated successfully',
      data: attendanceView.calculation(result),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await attendanceService.listVisible(req.validated.query, req.user);
    return success(res, {
      message: 'Attendance fetched successfully',
      data: attendanceView.many(result.items),
      meta: result.meta,
    });
  });

  summary = asyncHandler(async (req, res) => {
    const result = await attendanceService.summaryVisible(req.validated.query, req.user);
    return success(res, {
      message: 'Attendance summary fetched successfully',
      data: attendanceView.summaries(result.items),
      meta: result.meta,
    });
  });

  listOwn = asyncHandler(async (req, res) => {
    const result = await attendanceService.listOwn(req.user, req.validated.query);
    return success(res, {
      message: 'Your attendance fetched successfully',
      data: attendanceView.many(result.items),
      meta: result.meta,
    });
  });

  summaryOwn = asyncHandler(async (req, res) => {
    const result = await attendanceService.summaryOwn(req.user, req.validated.query);
    return success(res, {
      message: 'Your attendance summary fetched successfully',
      data: attendanceView.summary(result),
    });
  });

  getOwnById = asyncHandler(async (req, res) => {
    const record = await attendanceService.getOwnById(req.user, req.validated.params.id);
    return success(res, {
      message: 'Your attendance record fetched successfully',
      data: attendanceView.detail(record),
    });
  });

  getById = asyncHandler(async (req, res) => {
    const record = await attendanceService.getById(req.validated.params.id, req.user);
    return success(res, {
      message: 'Attendance record fetched successfully',
      data: attendanceView.detail(record),
    });
  });
}

module.exports = new AttendanceController();
