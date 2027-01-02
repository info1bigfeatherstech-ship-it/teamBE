const { formatDateOnly } = require('../../shifts/utils/shift-time');

function amount(value) {
  return value == null ? 0 : Number(value);
}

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
    department: record.department || null,
  };
}

function type(record) {
  if (!record) {
    return null;
  }
  return {
    id: record.id,
    name: record.name,
    code: record.code,
    description: record.description,
    isPaid: record.isPaid,
    allowHalfDay: record.allowHalfDay,
    allowShortLeave: record.allowShortLeave,
    allowHourlyLeave: record.allowHourlyLeave,
    isActive: record.isActive,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function types(records = []) {
  return records.map(type);
}

function balance(record) {
  const allocated = amount(record.allocated);
  const used = amount(record.used);
  const pending = amount(record.pending);
  return {
    id: record.id,
    year: record.year,
    allocated,
    used,
    pending,
    available: allocated - used - pending,
    leaveType: record.leaveType,
  };
}

function balances(payload) {
  return {
    employee: employee(payload.employee),
    year: payload.year,
    balances: payload.balances.map(balance),
  };
}

function request(record) {
  if (!record) {
    return null;
  }
  return {
    id: record.id,
    employeeId: record.employeeId,
    leaveTypeId: record.leaveTypeId,
    from: formatDateOnly(record.fromDate),
    to: formatDateOnly(record.toDate),
    dayPart: record.dayPart,
    hours: record.hours == null ? null : amount(record.hours),
    days: amount(record.days),
    chargedDates: (record.chargedDates || []).map(formatDateOnly),
    reason: record.reason,
    status: record.status,
    decisionNote: record.decisionNote,
    decidedAt: record.decidedAt,
    cancelledAt: record.cancelledAt,
    cancellationReason: record.cancellationReason || null,
    employee: employee(record.employee),
    leaveType: record.leaveType,
    createdBy: person(record.createdBy),
    decidedBy: person(record.decidedBy),
    cancelledBy: person(record.cancelledBy),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function requests(records = []) {
  return records.map(request);
}

function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

module.exports = {
  type,
  types,
  balance,
  balances,
  request,
  requests,
  status,
};
