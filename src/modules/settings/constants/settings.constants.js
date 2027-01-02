const env = require('../../../config/env');

const MODULE_NAME = 'settings';
const ROUTE_PREFIX = '/settings';

const PAYROLL_DAY_BASIS = Object.freeze({
  CALENDAR: 'CALENDAR',
  WORKING: 'WORKING',
});

const ATTENDANCE_BREAK_RULES = Object.freeze(['HALF_SHIFT', 'ALWAYS', 'NEVER']);
const ATTENDANCE_SINGLE_PUNCH_STATUSES = Object.freeze(['MISSING_PUNCH', 'ABSENT', 'HALF_DAY']);
const PAYROLL_DAY_BASES = Object.freeze(Object.values(PAYROLL_DAY_BASIS));

function defaultCompanySettings() {
  return {
    attendanceFullDayPercent: env.attendance.fullDayPercent,
    attendanceHalfDayPercent: env.attendance.halfDayPercent,
    attendanceShortDayEnabled: false,
    attendanceShortDayPercent: Math.max(1, Math.min(25, env.attendance.halfDayPercent - 1)),
    attendanceShortDayCredit: 0.75,
    attendanceBreakRule: 'HALF_SHIFT',
    attendanceRepeatPunchMinutes: 1,
    attendanceSinglePunchStatus: 'MISSING_PUNCH',
    attendanceSelfCheckInEnabled: false,
    leaveHalfDayEnabled: true,
    leaveShortEnabled: false,
    leaveHourlyEnabled: false,
    leaveHalfDayCharge: 0.5,
    leaveShortCharge: 0.25,
    leaveHourlyMaxHours: 4,
    payrollDayBasis: PAYROLL_DAY_BASIS.CALENDAR,
  };
}

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  PAYROLL_DAY_BASIS,
  PAYROLL_DAY_BASES,
  ATTENDANCE_BREAK_RULES,
  ATTENDANCE_SINGLE_PUNCH_STATUSES,
  defaultCompanySettings,
};
