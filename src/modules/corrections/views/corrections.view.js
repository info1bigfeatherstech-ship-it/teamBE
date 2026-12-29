const { formatDateOnly } = require('../../shifts/utils/shift-time');
const punchesView = require('../../punches/views/punches.view');

function person(user) {
  if (!user) {
    return null;
  }
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    fullName: `${user.firstName} ${user.lastName}`.trim(),
  };
}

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
  };
}

function one(record) {
  if (!record) {
    return null;
  }
  return {
    id: record.id,
    type: record.type,
    employeeId: record.employeeId,
    punchId: record.punchId,
    shiftDate: formatDateOnly(record.shiftDate),
    reason: record.reason,
    previousStatus: record.previousStatus,
    newStatus: record.newStatus,
    previousPunchCount: record.previousPunchCount,
    newPunchCount: record.newPunchCount,
    previousWorkedMinutes: record.previousWorkedMinutes,
    newWorkedMinutes: record.newWorkedMinutes,
    employee: employee(record.employee),
    punch: punchesView.one(record.punch),
    createdBy: person(record.createdBy),
    createdAt: record.createdAt,
  };
}

function many(records = []) {
  return records.map(one);
}

function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

module.exports = {
  one,
  many,
  status,
};
