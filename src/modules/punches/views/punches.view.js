const { formatDateOnly } = require('../../shifts/utils/shift-time');

function one(punch) {
  if (!punch) {
    return null;
  }

  return {
    id: punch.id,
    employeeId: punch.employeeId,
    employeeCode: punch.employeeCode,
    punchedAt: punch.punchedAt,
    officeDate: formatDateOnly(punch.officeDate),
    shiftDate: formatDateOnly(punch.shiftDate),
    shiftId: punch.shiftId,
    shift: punch.shift
      ? {
          id: punch.shift.id,
          name: punch.shift.name,
          code: punch.shift.code,
          startTime: punch.shift.startTime,
          endTime: punch.shift.endTime,
          crossesMidnight: punch.shift.crossesMidnight,
        }
      : null,
    method: punch.method,
    source: punch.source,
    isIgnored: punch.isIgnored,
    deviceId: punch.deviceId,
    siteId: punch.siteId,
    vendor: punch.vendor,
    rawEventId: punch.rawEventId,
    recordedByUserId: punch.recordedByUserId,
    employee: punch.employee
      ? {
          id: punch.employee.id,
          employeeCode: punch.employee.employeeCode,
          firstName: punch.employee.firstName,
          lastName: punch.employee.lastName,
          fullName: `${punch.employee.firstName} ${punch.employee.lastName}`.trim(),
          isActive: punch.employee.isActive,
        }
      : null,
    createdAt: punch.createdAt,
  };
}

function today(payload) {
  const shift = payload.shift;
  return {
    enabled: payload.enabled,
    serverTime: payload.serverTime,
    shiftDate: payload.shiftDate,
    shift: shift
      ? {
          id: shift.id,
          name: shift.name,
          code: shift.code,
          startTime: shift.startTime,
          endTime: shift.endTime,
          crossesMidnight: shift.crossesMidnight,
        }
      : null,
    state: payload.state,
    nextAction: payload.nextAction,
    blockedReason: payload.blockedReason,
    checkInAt: payload.checkInAt,
    checkOutAt: payload.checkOutAt,
    checkOutAvailableAt: payload.checkOutAvailableAt,
    punches: many(payload.punches),
  };
}

function many(punches = []) {
  return punches.map(one);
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
  today,
  status,
};
