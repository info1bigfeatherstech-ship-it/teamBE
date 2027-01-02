const dashboardModel = require('../models/dashboard.model');
const dashboardConstants = require('../constants/dashboard.constants');
const attendanceService = require('../../attendance/services/attendance.service');
const { resolveTeamScope, scopeRecords } = require('../../../common/security/team-scope');
const { getCompanyTimeZone } = require('../../../common/utils/timezone');
const { todayInCompany, toDateOnly } = require('../../shifts/utils/shift-time');
const { ATTENDANCE_STATUSES } = require('../../attendance/constants/attendance.constants');
const { TASK_STATUSES } = require('../../tasks/constants/tasks.constants');

const { OPEN_TASK_STATUSES, NOT_MARKED, TEAM_ROLES } = dashboardConstants;

function countBy(statuses, groups) {
  const counts = Object.fromEntries(statuses.map((status) => [status, 0]));
  for (const group of groups) {
    counts[group.status] = group._count._all;
  }
  return counts;
}

const sum = (counts) => Object.values(counts).reduce((total, value) => total + value, 0);

function taskCounts(result, statuses) {
  const byStatus = countBy(statuses, result.tasks);
  return {
    open: sum(OPEN_TASK_STATUSES.map((status) => byStatus[status])),
    overdue: result.overdue,
    dueToday: result.dueToday,
    byStatus,
  };
}

function buildOwn(employee, result, month, year) {
  const byStatus = countBy(ATTENDANCE_STATUSES, result.month);
  return {
    employee,
    todayAttendance: result.attendance,
    monthAttendance: {
      month,
      totalDays: sum(byStatus),
      workedMinutes: result.month.reduce((total, group) => total + (group._sum.workedMinutes || 0), 0),
      byStatus,
    },
    leaveBalances: { year, balances: result.balances },
    tasks: { ...taskCounts(result, OPEN_TASK_STATUSES), next: result.nextTasks },
    pendingLeaveRequests: result.leaves,
    pendingCorrectionRequests: result.corrections,
    unreadNotifications: result.unread,
  };
}

function buildTeam(scope, result) {
  const byStatus = countBy(ATTENDANCE_STATUSES, result.attendance);
  const marked = sum(byStatus);
  return {
    scope: scope.restricted ? 'TEAM' : 'COMPANY',
    headcount: result.headcount,
    todayAttendance: {
      marked,
      notMarked: Math.max(result.headcount - marked, 0),
      byStatus: { ...byStatus, [NOT_MARKED]: Math.max(result.headcount - marked, 0) },
    },
    pendingApprovals: {
      total: result.leaves.total + result.corrections.total,
      leave: result.leaves,
      corrections: result.corrections,
    },
    onLeaveToday: result.onLeave,
    tasks: { total: sum(countBy(TASK_STATUSES, result.tasks)), ...taskCounts(result, TASK_STATUSES) },
  };
}

function memberFilter(memberWhere) {
  return Object.keys(memberWhere).length > 0 ? { employee: memberWhere } : {};
}

class DashboardService {
  async getStatus() {
    return dashboardModel.getStatus(dashboardConstants.MODULE_NAME);
  }

  async getDashboard(actor) {
    const date = todayInCompany();
    const today = toDateOnly(date);
    const month = date.slice(0, 7);
    const monthStart = toDateOnly(`${month}-01`);
    const year = Number(date.slice(0, 4));

    const [employee, scope] = await Promise.all([
      dashboardModel.findOwnEmployee(actor.id),
      TEAM_ROLES.includes(actor.roleCode) ? resolveTeamScope(actor) : null,
    ]);

    // The shared scope includes the manager's own record; this view covers direct reports only.
    const memberWhere = scope?.restricted && employee ? { reportingManagerId: employee.id } : {};

    const refresh = [];
    if (employee) {
      refresh.push({ employeeId: employee.id, date: { gte: monthStart, lte: today } });
    }
    if (scope) {
      refresh.push(scopeRecords({ date: today, employee: memberWhere }, scope));
    }
    if (refresh.length > 0) {
      await attendanceService.refreshEndedShifts({ OR: refresh });
    }

    const [own, team, holidays, unread] = await Promise.all([
      employee ? dashboardModel.loadOwn({ employeeId: employee.id, userId: actor.id, today, monthStart, year }) : null,
      scope
        ? dashboardModel.loadTeam({
            scope,
            memberWhere,
            today,
            // Nobody may decide their own request.
            approvalWhere: employee ? { ...memberFilter(memberWhere), employeeId: { not: employee.id } } : {},
            taskWhere: scope.restricted
              ? {
                  OR: [
                    { createdByUserId: actor.id },
                    ...(employee ? [{ project: { managerEmployeeId: employee.id } }] : []),
                  ],
                }
              : {},
          })
        : null,
      dashboardModel.findUpcomingHolidays(today),
      employee ? null : dashboardModel.countUnread(actor.id),
    ]);

    return {
      date,
      timezone: getCompanyTimeZone(),
      role: actor.roleCode,
      me: own ? buildOwn(employee, own, month, year) : null,
      team: team ? buildTeam(scope, team) : null,
      unreadNotifications: own ? own.unread : unread,
      upcomingHolidays: holidays,
    };
  }
}

module.exports = new DashboardService();
