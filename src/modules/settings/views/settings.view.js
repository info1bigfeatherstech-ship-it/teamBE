function amount(value) {
  return value == null ? null : Number(value);
}

function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

function one(record) {
  if (!record) {
    return null;
  }

  return {
    id: record.id,
    timezone: record.company?.timezone || null,
    attendanceFullDayPercent: record.attendanceFullDayPercent,
    attendanceHalfDayPercent: record.attendanceHalfDayPercent,
    attendanceShortDayEnabled: record.attendanceShortDayEnabled,
    attendanceShortDayPercent: record.attendanceShortDayPercent,
    attendanceShortDayCredit: amount(record.attendanceShortDayCredit),
    attendanceBreakRule: record.attendanceBreakRule,
    attendanceRepeatPunchMinutes: record.attendanceRepeatPunchMinutes,
    attendanceSinglePunchStatus: record.attendanceSinglePunchStatus,
    attendanceSelfCheckInEnabled: record.attendanceSelfCheckInEnabled === true,
    leaveHalfDayEnabled: record.leaveHalfDayEnabled,
    leaveShortEnabled: record.leaveShortEnabled,
    leaveHourlyEnabled: record.leaveHourlyEnabled,
    leaveHalfDayCharge: amount(record.leaveHalfDayCharge),
    leaveShortCharge: amount(record.leaveShortCharge),
    leaveHourlyMaxHours: amount(record.leaveHourlyMaxHours),
    payrollDayBasis: record.payrollDayBasis,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

module.exports = {
  status,
  one,
};
