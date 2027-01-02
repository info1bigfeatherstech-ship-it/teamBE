const { formatDateOnly } = require('../utils/shift-time');
const { WEEKDAY_NAMES } = require('../constants/shifts.constants');

function one(shift) {
  if (!shift) {
    return null;
  }

  return {
    id: shift.id,
    name: shift.name,
    code: shift.code,
    description: shift.description,
    startTime: shift.startTime,
    endTime: shift.endTime,
    crossesMidnight: shift.crossesMidnight,
    graceMinutes: shift.graceMinutes,
    breakMinutes: shift.breakMinutes,
    weeklyOffDays: shift.weeklyOffDays,
    weeklyOffNames: shift.weeklyOffDays.map((day) => WEEKDAY_NAMES[day]),
    isActive: shift.isActive,
    createdAt: shift.createdAt,
    updatedAt: shift.updatedAt,
  };
}

function many(shifts = []) {
  return shifts.map(one);
}

function assignment(record) {
  if (!record) {
    return null;
  }

  return {
    id: record.id,
    effectiveFrom: formatDateOnly(record.effectiveFrom),
    effectiveTo: formatDateOnly(record.effectiveTo),
    createdAt: record.createdAt,
    shift: one(record.shift),
    employee: record.employee
      ? {
          id: record.employee.id,
          employeeCode: record.employee.employeeCode,
          firstName: record.employee.firstName,
          lastName: record.employee.lastName,
          fullName: `${record.employee.firstName} ${record.employee.lastName}`.trim(),
          isActive: record.employee.isActive,
        }
      : null,
  };
}

function assignments(records = []) {
  return records.map(assignment);
}

function current(payload) {
  return {
    date: payload.date,
    weekday: payload.weekday,
    weekdayName: WEEKDAY_NAMES[payload.weekday],
    isWeeklyOff: payload.isWeeklyOff,
    holiday: payload.holiday ? { id: payload.holiday.id, name: payload.holiday.name } : null,
    assignment: assignment(payload.assignment),
  };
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
  assignment,
  assignments,
  current,
  status,
};
