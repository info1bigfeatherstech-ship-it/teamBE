const { formatDateOnly } = require('../../shifts/utils/shift-time');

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
  };
}

function blockers(payload) {
  if (!payload) {
    return null;
  }
  return {
    pendingLeaves: {
      count: payload.pendingLeaves.count,
      items: payload.pendingLeaves.items.map((row) => ({
        id: row.id,
        from: formatDateOnly(row.fromDate),
        to: formatDateOnly(row.toDate),
        employee: employee(row.employee),
      })),
    },
    pendingCorrectionRequests: {
      count: payload.pendingCorrectionRequests.count,
      items: payload.pendingCorrectionRequests.items.map((row) => ({
        id: row.id,
        shiftDate: formatDateOnly(row.shiftDate),
        employee: employee(row.employee),
      })),
    },
    inProgressDays: {
      count: payload.inProgressDays.count,
      items: payload.inProgressDays.items.map((row) => ({
        id: row.id,
        date: formatDateOnly(row.date),
        employee: employee(row.employee),
      })),
    },
    missingPunches: {
      count: payload.missingPunches.count,
      items: payload.missingPunches.items.map((row) => ({
        id: row.id,
        date: formatDateOnly(row.date),
        employee: employee(row.employee),
      })),
    },
    missingShifts: {
      count: payload.missingShifts.count,
      items: payload.missingShifts.items.map(employee),
    },
  };
}

function one(record) {
  return {
    month: record.month,
    status: record.status,
    storedStatus: record.storedStatus,
    from: record.from,
    to: record.to,
    closeNote: record.closeNote,
    closedAt: record.closedAt,
    closedBy: person(record.closedBy),
    reopenReason: record.reopenReason,
    reopenedAt: record.reopenedAt,
    reopenedBy: person(record.reopenedBy),
    blockers: blockers(record.blockers),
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
  blockers,
};
