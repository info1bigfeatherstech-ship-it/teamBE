const { formatDateOnly, toDateOnly } = require('../../shifts/utils/shift-time');

const DAY_MS = 24 * 60 * 60 * 1000;
const amount = (value) => (value == null ? 0 : Number(value));
const list = ({ total, items }, map) => ({ total, items: items.map(map) });

function person(record) {
  return {
    id: record.id,
    employeeCode: record.employeeCode,
    firstName: record.firstName,
    lastName: record.lastName,
    fullName: `${record.firstName} ${record.lastName}`.trim(),
  };
}

const owner = (record) => (record.employee ? { employee: person(record.employee) } : {});

function leave(record) {
  return {
    id: record.id,
    ...owner(record),
    from: formatDateOnly(record.fromDate),
    to: formatDateOnly(record.toDate),
    dayPart: record.dayPart,
    hours: record.hours == null ? null : amount(record.hours),
    days: amount(record.days),
    reason: record.reason,
    leaveType: record.leaveType,
    createdAt: record.createdAt,
  };
}

function correction(record) {
  return {
    id: record.id,
    ...owner(record),
    shiftDate: formatDateOnly(record.shiftDate),
    checkInAt: record.checkInAt,
    checkOutAt: record.checkOutAt,
    reason: record.reason,
    createdAt: record.createdAt,
  };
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
    available: Math.round((allocated - used - pending) * 100) / 100,
    leaveType: record.leaveType,
  };
}

function task({ task: record, status, progressPercent }, today) {
  const dueDate = formatDateOnly(record.dueDate);
  return {
    id: record.id,
    title: record.title,
    status,
    priority: record.priority,
    progressPercent,
    startDate: formatDateOnly(record.startDate),
    dueDate,
    overdue: Boolean(dueDate && dueDate < today),
    project: record.project || null,
  };
}

function me(payload, today) {
  if (!payload) {
    return null;
  }
  const day = payload.todayAttendance;
  return {
    employee: {
      ...person(payload.employee),
      department: payload.employee.department,
      designation: payload.employee.designation,
    },
    todayAttendance: day ? { ...day, date: formatDateOnly(day.date) } : null,
    monthAttendance: payload.monthAttendance,
    leaveBalances: { year: payload.leaveBalances.year, balances: payload.leaveBalances.balances.map(balance) },
    tasks: { ...payload.tasks, next: payload.tasks.next.map((row) => task(row, today)) },
    pendingLeaveRequests: list(payload.pendingLeaveRequests, leave),
    pendingCorrectionRequests: list(payload.pendingCorrectionRequests, correction),
    unreadNotifications: payload.unreadNotifications,
  };
}

function team(payload) {
  if (!payload) {
    return null;
  }
  return {
    scope: payload.scope,
    headcount: payload.headcount,
    todayAttendance: payload.todayAttendance,
    pendingApprovals: {
      total: payload.pendingApprovals.total,
      leave: list(payload.pendingApprovals.leave, leave),
      corrections: list(payload.pendingApprovals.corrections, correction),
    },
    onLeaveToday: list(payload.onLeaveToday, leave),
    tasks: payload.tasks,
  };
}

function dashboard(payload) {
  const today = toDateOnly(payload.date);
  return {
    date: payload.date,
    timezone: payload.timezone,
    role: payload.role,
    unreadNotifications: payload.unreadNotifications,
    me: me(payload.me, payload.date),
    team: team(payload.team),
    upcomingHolidays: payload.upcomingHolidays.map((holiday) => {
      const date = formatDateOnly(holiday.date);
      return {
        id: holiday.id,
        date,
        name: holiday.name,
        description: holiday.description,
        daysAway: Math.round((toDateOnly(date) - today) / DAY_MS),
      };
    }),
  };
}

function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

module.exports = {
  dashboard,
  status,
};
