/**
 * Attendance data access.
 * Prisma queries for this module belong here.
 */
class AttendanceModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'pending',
    };
  }
}

module.exports = new AttendanceModel();
