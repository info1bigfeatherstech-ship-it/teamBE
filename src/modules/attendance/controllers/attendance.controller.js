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
}

module.exports = new AttendanceController();
