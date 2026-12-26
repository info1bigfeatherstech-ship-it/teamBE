const attendanceModel = require('../models/attendance.model');
const attendanceConstants = require('../constants/attendance.constants');

class AttendanceService {
  async getStatus() {
    return attendanceModel.getStatus(attendanceConstants.MODULE_NAME);
  }
}

module.exports = new AttendanceService();
