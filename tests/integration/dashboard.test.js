process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { officeDateInTimeZone } = require('../../src/common/utils/timezone');
const { toDateOnly, addDays } = require('../../src/modules/shifts/utils/shift-time');
const { createCompanyFixture } = require('../helpers/company');

const app = createApp();
const today = officeDateInTimeZone(new Date(), 'Asia/Kolkata');
const year = Number(today.slice(0, 4));
const day = (offset = 0) => toDateOnly(addDays(today, offset));

let f;
let other;
let adminId;
let manager;
let worker;
let unlinked;
const people = {};
const tasks = {};

async function dashboard(token) {
  const response = await f.api('get', '/dashboard', token);
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data;
}

describe('Dashboard', () => {
  before(async () => {
    await connectDatabase();
    const prisma = getRequiredPrisma();
    f = await createCompanyFixture(app);
    other = await createCompanyFixture(app);
    const { companyId } = f;
    adminId = (await prisma.user.findFirst({ where: { companyId } })).id;
    manager = await f.user('MANAGER');
    worker = await f.user('EMPLOYEE');
    unlinked = await f.user('MANAGER');
    people.boss = await f.employee({ login: manager });
    people.report = await f.employee({ login: worker, managerId: people.boss.id });
    people.away = await f.employee({ managerId: people.boss.id });
    people.other = await f.employee();
    await other.employee();

    await prisma.attendanceDay.create({
      data: {
        companyId, employeeId: people.report.id, date: day(), shiftId: f.shift.id, status: 'PRESENT',
        checkInAt: new Date(), workedMinutes: 480, isFinalized: true, shiftEndsAt: new Date(), calculatedAt: new Date(),
      },
    });
    await prisma.leaveBalance.createMany({
      data: [
        { companyId, employeeId: people.report.id, leaveTypeId: f.paid.id, year, allocated: 10, used: 2, pending: 1 },
        { companyId, employeeId: people.report.id, leaveTypeId: f.paid.id, year: year - 1, allocated: 5 },
      ],
    });

    const leave = (person, status, from, to = from, charged = [from]) => ({
      companyId, employeeId: person.id, leaveTypeId: f.paid.id, fromDate: day(from), toDate: day(to),
      days: charged.length, chargedDates: charged.map(day), reason: 'Family', status, createdByUserId: adminId,
    });
    await prisma.leaveRequest.createMany({
      data: [
        leave(people.report, 'PENDING', 10),
        leave(people.boss, 'PENDING', 11),
        leave(people.other, 'PENDING', 12),
        leave(people.away, 'APPROVED', -1, 1, [-1, 0, 1]),
        leave(people.other, 'APPROVED', -1, 1, [-1, 1]),
      ],
    });
    await prisma.correctionRequest.createMany({
      data: [people.report, people.other].map((person) => ({
        companyId, employeeId: person.id, shiftDate: day(-2), checkInAt: new Date(day(-2).getTime() + 4 * 3600000),
        reason: 'Forgot', createdByUserId: adminId,
      })),
    });
    await prisma.notification.createMany({
      data: [null, null, new Date()].map((readAt) => ({
        companyId, userId: worker.id, type: 'test', title: 'Hello', body: 'World', readAt,
      })),
    });
    await prisma.holiday.createMany({
      data: [-3, 2, 5, 9, 20, 30, 40].map((offset) => ({
        companyId, date: day(offset), name: `Holiday ${offset}`, createdByUserId: adminId,
      })),
    });

    const project = await prisma.taskProject.create({
      data: { companyId, name: 'Launch', managerEmployeeId: people.boss.id, createdByUserId: adminId },
    });
    const task = async (key, { due = null, status = 'TODO', mine = status, by = adminId, projectId = null, assignee = people.report }) => {
      tasks[key] = await prisma.task.create({
        data: { companyId, title: key, status, dueDate: due === null ? null : day(due), createdByUserId: by, projectId },
      });
      await prisma.taskAssignee.create({ data: { companyId, taskId: tasks[key].id, employeeId: assignee.id, status: mine } });
    };
    await task('late', { due: -1, projectId: project.id });
    await task('now', { due: 0, status: 'IN_PROGRESS', by: manager.id });
    await task('someday', {});
    await task('done', { due: -5, status: 'DONE' });
    await task('shared', { due: -5, status: 'IN_PROGRESS', mine: 'DONE' });
    await task('cancelled', { due: -5, status: 'CANCELLED', mine: 'TODO' });
    await task('elsewhere', { due: 3, assignee: people.other });
  });

  after(async () => {
    await f?.destroy();
    await other?.destroy();
    await disconnectDatabase();
  });

  it('keeps the status endpoint and requires a company login', async () => {
    const status = await request(app).get('/api/v1/dashboard/status');
    assert.equal(status.status, 200);
    assert.equal(status.body.data.persistence, 'ready');
    assert.equal((await request(app).get('/api/v1/dashboard')).status, 401);
    assert.equal((await f.api('get', '/dashboard', f.platform)).status, 403);
  });

  it('shows an employee only their own data', async () => {
    const data = await dashboard(worker.token);
    assert.equal(data.date, today);
    assert.equal(data.timezone, 'Asia/Kolkata');
    assert.equal(data.team, null);
    const { me } = data;
    assert.equal(me.employee.id, people.report.id);
    assert.equal(me.todayAttendance.status, 'PRESENT');
    assert.equal(me.todayAttendance.date, today);
    assert.equal(me.monthAttendance.month, today.slice(0, 7));
    assert.equal(me.monthAttendance.byStatus.PRESENT, 1);
    assert.equal(me.monthAttendance.byStatus.ABSENT, 0);
    assert.equal(me.monthAttendance.workedMinutes, 480);
    assert.equal(me.leaveBalances.year, year);
    assert.equal(me.leaveBalances.balances.length, 1);
    assert.equal(me.leaveBalances.balances[0].available, 7);
    assert.deepEqual([me.tasks.open, me.tasks.overdue, me.tasks.dueToday], [3, 1, 1]);
    assert.deepEqual(me.tasks.next.map((t) => t.title), ['late', 'now', 'someday']);
    assert.equal(me.tasks.next[0].overdue, true);
    assert.equal(me.pendingLeaveRequests.total, 1);
    assert.equal(me.pendingCorrectionRequests.items.length, 1);
    assert.equal(me.unreadNotifications, 2);
    assert.equal(data.upcomingHolidays.length, 5);
    assert.equal(data.upcomingHolidays[0].daysAway, 2);
  });

  it('shows the whole company to an admin', async () => {
    const { me, team, upcomingHolidays } = await dashboard(f.admin);
    assert.equal(me, null);
    assert.equal(team.scope, 'COMPANY');
    assert.equal(team.headcount, 4);
    assert.equal(team.todayAttendance.byStatus.PRESENT, 1);
    assert.equal(team.todayAttendance.byStatus.NOT_MARKED, 3);
    assert.equal(team.pendingApprovals.leave.total, 3);
    assert.equal(team.pendingApprovals.corrections.total, 2);
    assert.equal(team.pendingApprovals.total, 5);
    assert.deepEqual(team.onLeaveToday.items.map((l) => l.employee.id), [people.away.id]);
    assert.deepEqual([team.tasks.total, team.tasks.open, team.tasks.overdue, team.tasks.dueToday], [7, 5, 2, 1]);
    assert.equal(upcomingHolidays.length, 5);
  });

  it('limits a manager to direct reports and their own tasks', async () => {
    const { me, team } = await dashboard(manager.token);
    assert.equal(me.todayAttendance, null);
    assert.equal(me.pendingLeaveRequests.total, 1);
    assert.equal(team.scope, 'TEAM');
    assert.equal(team.headcount, 2);
    assert.equal(team.todayAttendance.notMarked, 1);
    assert.deepEqual(team.pendingApprovals.leave.items.map((l) => l.employee.id), [people.report.id]);
    assert.equal(team.pendingApprovals.corrections.total, 1);
    assert.equal(team.onLeaveToday.total, 1);
    assert.deepEqual([team.tasks.total, team.tasks.overdue, team.tasks.dueToday], [2, 1, 1]);
  });

  it('gives an unlinked manager an empty team', async () => {
    const { me, team } = await dashboard(unlinked.token);
    assert.equal(me, null);
    assert.equal(team.headcount, 0);
    assert.equal(team.pendingApprovals.total, 0);
    assert.equal(team.tasks.total, 0);
  });

  it('does not leak across companies', async () => {
    const data = await other.ok('get', '/dashboard');
    assert.equal(data.team.headcount, 1);
    assert.equal(data.team.tasks.total, 0);
    assert.equal(data.team.pendingApprovals.total, 0);
    assert.deepEqual(data.upcomingHolidays, []);
  });
});
