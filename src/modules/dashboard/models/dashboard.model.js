const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { requireCompanyId } = require('../../../common/tenant/context');
const { scopeEmployees, scopeRecords } = require('../../../common/security/team-scope');
const { OPEN_TASK_STATUSES, LIMITS } = require('../constants/dashboard.constants');

const personSelect = { id: true, employeeCode: true, firstName: true, lastName: true };
const leaveTypeSelect = { id: true, name: true, code: true, isPaid: true };
const leaveSelect = {
  id: true,
  fromDate: true,
  toDate: true,
  dayPart: true,
  hours: true,
  days: true,
  reason: true,
  createdAt: true,
  leaveType: { select: leaveTypeSelect },
};
const correctionSelect = { id: true, shiftDate: true, checkInAt: true, checkOutAt: true, reason: true, createdAt: true };
const openStatus = { in: OPEN_TASK_STATUSES };

const scoped = (where = {}) => ({ AND: [{ companyId: requireCompanyId() }, where] });

async function read(work) {
  try {
    return await work(getRequiredPrisma());
  } catch (error) {
    throw mapPrismaError(error, 'Failed to load dashboard');
  }
}

async function counted(delegate, args) {
  const [total, items] = await Promise.all([delegate.count({ where: args.where }), delegate.findMany(args)]);
  return { total, items };
}

const pendingLeaves = (db, where, withEmployee) =>
  counted(db.leaveRequest, {
    where: scoped({ ...where, status: 'PENDING' }),
    select: withEmployee ? { ...leaveSelect, employee: { select: personSelect } } : leaveSelect,
    orderBy: [{ fromDate: 'asc' }, { id: 'asc' }],
    take: LIMITS.requests,
  });

const pendingCorrections = (db, where, withEmployee) =>
  counted(db.correctionRequest, {
    where: scoped({ ...where, status: 'PENDING' }),
    select: withEmployee ? { ...correctionSelect, employee: { select: personSelect } } : correctionSelect,
    orderBy: [{ shiftDate: 'asc' }, { id: 'asc' }],
    take: LIMITS.requests,
  });

class DashboardModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'ready',
    };
  }

  findOwnEmployee(userId) {
    return read((db) =>
      db.employee.findFirst({
        where: { companyId: requireCompanyId(), userId, isActive: true },
        select: {
          ...personSelect,
          department: { select: { id: true, name: true, code: true } },
          designation: { select: { id: true, name: true, code: true } },
        },
      })
    );
  }

  loadOwn({ employeeId, userId, today, monthStart, year }) {
    return read(async (db) => {
      const mine = (dueDate) =>
        scoped({ employeeId, status: openStatus, task: { status: openStatus, ...(dueDate ? { dueDate } : {}) } });

      const [attendance, month, balances, tasks, overdue, dueToday, nextTasks, leaves, corrections, unread] =
        await Promise.all([
          db.attendanceDay.findFirst({
            where: scoped({ employeeId, date: today }),
            select: {
              id: true,
              date: true,
              status: true,
              checkInAt: true,
              checkOutAt: true,
              lastPunchAt: true,
              punchCount: true,
              workedMinutes: true,
              lateMinutes: true,
              earlyLeaveMinutes: true,
              isFinalized: true,
              leaveDayPart: true,
              shift: { select: { id: true, name: true, code: true, startTime: true, endTime: true } },
            },
          }),
          db.attendanceDay.groupBy({
            by: ['status'],
            where: scoped({ employeeId, date: { gte: monthStart, lte: today } }),
            _count: { _all: true },
            _sum: { workedMinutes: true },
          }),
          db.leaveBalance.findMany({
            where: scoped({ employeeId, year }),
            select: {
              id: true,
              year: true,
              allocated: true,
              used: true,
              pending: true,
              leaveType: { select: leaveTypeSelect },
            },
            orderBy: [{ leaveType: { name: 'asc' } }, { id: 'asc' }],
            take: LIMITS.leaveBalances,
          }),
          db.taskAssignee.groupBy({ by: ['status'], where: mine(), _count: { _all: true } }),
          db.taskAssignee.count({ where: mine({ lt: today }) }),
          db.taskAssignee.count({ where: mine(today) }),
          db.taskAssignee.findMany({
            where: mine(),
            select: {
              status: true,
              progressPercent: true,
              task: {
                select: {
                  id: true,
                  title: true,
                  priority: true,
                  startDate: true,
                  dueDate: true,
                  project: { select: { id: true, name: true } },
                },
              },
            },
            orderBy: [
              { task: { dueDate: { sort: 'asc', nulls: 'last' } } },
              { task: { priority: 'desc' } },
              { taskId: 'asc' },
            ],
            take: LIMITS.tasks,
          }),
          pendingLeaves(db, { employeeId }, false),
          pendingCorrections(db, { employeeId }, false),
          db.notification.count({ where: scoped({ userId, readAt: null }) }),
        ]);

      return { attendance, month, balances, tasks, overdue, dueToday, nextTasks, leaves, corrections, unread };
    });
  }

  loadTeam({ scope, memberWhere, approvalWhere, taskWhere, today }) {
    return read(async (db) => {
      const members = scopeEmployees({ isActive: true, ...memberWhere }, scope);
      const records = (where) => scopeRecords({ AND: [{ employee: members }, where] }, scope);
      const openTasks = (dueDate) => scoped({ AND: [taskWhere, { status: openStatus, dueDate }] });

      const [headcount, attendance, leaves, corrections, onLeave, tasks, overdue, dueToday] = await Promise.all([
        db.employee.count({ where: scoped(members) }),
        db.attendanceDay.groupBy({ by: ['status'], where: scoped(records({ date: today })), _count: { _all: true } }),
        pendingLeaves(db, scopeRecords(approvalWhere, scope), true),
        pendingCorrections(db, scopeRecords(approvalWhere, scope), true),
        counted(db.leaveRequest, {
          where: scoped(
            records({
              status: 'APPROVED',
              fromDate: { lte: today },
              toDate: { gte: today },
              // A weekly off inside a leave range is not charged. Old requests have no charged dates.
              OR: [{ chargedDates: { has: today } }, { chargedDates: { isEmpty: true } }],
            })
          ),
          select: { ...leaveSelect, employee: { select: personSelect } },
          orderBy: [{ employee: { firstName: 'asc' } }, { id: 'asc' }],
          take: LIMITS.onLeave,
        }),
        db.task.groupBy({ by: ['status'], where: scoped(taskWhere), _count: { _all: true } }),
        db.task.count({ where: openTasks({ lt: today }) }),
        db.task.count({ where: openTasks(today) }),
      ]);

      return { headcount, attendance, leaves, corrections, onLeave, tasks, overdue, dueToday };
    });
  }

  countUnread(userId) {
    return read((db) => db.notification.count({ where: scoped({ userId, readAt: null }) }));
  }

  findUpcomingHolidays(today) {
    return read((db) =>
      db.holiday.findMany({
        where: scoped({ date: { gte: today } }),
        select: { id: true, date: true, name: true, description: true },
        orderBy: { date: 'asc' },
        take: LIMITS.holidays,
      })
    );
  }
}

module.exports = new DashboardModel();
