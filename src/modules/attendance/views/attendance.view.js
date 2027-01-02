const { formatDateOnly } = require('../../shifts/utils/shift-time');
const { officeTimeOf } = require('../../punches/utils/punch-time');

function employee(record) {
  if (!record) {
    return null;
  }
  return {
    id: record.id,
    employeeCode: record.employeeCode,
    firstName: record.firstName,
    lastName: record.lastName,
    fullName: `${record.firstName} ${record.lastName}`.trim(),
    isActive: record.isActive,
    department: record.department || null,
  };
}

function one(record) {
  if (!record) {
    return null;
  }
  return {
    id: record.id,
    date: formatDateOnly(record.date),
    status: record.status,
    isWeeklyOff: record.isWeeklyOff,
    checkInAt: record.checkInAt,
    checkOutAt: record.checkOutAt,
    checkInTime: record.checkInAt ? officeTimeOf(record.checkInAt) : null,
    checkOutTime: record.checkOutAt ? officeTimeOf(record.checkOutAt) : null,
    lastPunchAt: record.lastPunchAt,
    lastPunchTime: record.lastPunchAt ? officeTimeOf(record.lastPunchAt) : null,
    shiftEndsAt: record.shiftEndsAt,
    isFinalized: record.isFinalized,
    punchCount: record.punchCount,
    scheduledMinutes: record.scheduledMinutes,
    workedMinutes: record.workedMinutes,
    lateMinutes: record.lateMinutes,
    earlyLeaveMinutes: record.earlyLeaveMinutes,
    leaveRequestId: record.leaveRequestId,
    leaveDayPart: record.leaveDayPart,
    holiday: record.holiday ? { id: record.holiday.id, name: record.holiday.name } : null,
    employee: employee(record.employee),
    shift: record.shift || null,
    calculatedAt: record.calculatedAt,
  };
}

function detail(record) {
  return {
    ...one(record),
    punchTimeline: record.punchTimeline.map((entry) => ({
      punchId: entry.punchId,
      punchedAt: entry.punchedAt,
      time: officeTimeOf(entry.punchedAt),
      type: entry.type,
      gapMinutes: entry.gapMinutes,
      method: entry.method,
      source: entry.source,
    })),
  };
}

function many(records = []) {
  return records.map(one);
}

function summary(item) {
  return { ...item, employee: employee(item.employee) };
}

function summaries(items = []) {
  return items.map(summary);
}

function calculation(result) {
  return result;
}

function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

module.exports = {
  one,
  detail,
  many,
  summary,
  summaries,
  calculation,
  status,
};
