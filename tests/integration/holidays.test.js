process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { createCompanyFixture } = require('../helpers/company');
const { countLeaveDays, adjustLeaveForHoliday } = require('../../src/modules/leaves/utils/leave-days');
const { calculateAttendanceDay } = require('../../src/modules/attendance/utils/attendance-calculator');

const app = createApp();
const UNKNOWN_ID = '11111111-1111-4111-8111-111111111111';

describe('Holiday rules', () => {
  const shift = { id: 's', startTime: '09:30', endTime: '18:30', breakMinutes: 60, graceMinutes: 10, weeklyOffDays: [0] };
  const assignments = [{ effectiveFrom: '2026-01-01', effectiveTo: null, shift }];
  const now = new Date('2026-12-01T00:00:00Z');

  it('skips holidays when counting leave', () => {
    const counted = countLeaveDays({ from: '2026-04-06', to: '2026-04-08', dayPart: 'FULL', assignments, holidays: ['2026-04-07'] });
    assert.equal(counted.days, 2);
    assert.deepEqual(counted.chargedDates, ['2026-04-06', '2026-04-08']);
    const none = countLeaveDays({ from: '2026-04-07', to: '2026-04-07', dayPart: 'FIRST_HALF', assignments, holidays: ['2026-04-07'] });
    assert.deepEqual(none, { status: 'no_working_day', onHoliday: true });
  });

  it('nets a move inside one request and ignores weekly offs', () => {
    const base = { from: '2026-04-06', to: '2026-04-07', dayPart: 'FULL', days: 1, chargedDates: ['2026-04-06'], assignments };
    const moved = adjustLeaveForHoliday({ ...base, removedDate: '2026-04-07', addedDate: '2026-04-06' });
    assert.deepEqual(moved, { cancel: false, days: 1, delta: 0, chargedDates: ['2026-04-07'] });
    const weekend = { ...base, from: '2026-04-05', to: '2026-04-06' };
    assert.equal(adjustLeaveForHoliday({ ...weekend, removedDate: '2026-04-05' }), null);
  });

  it('records holiday work without lateness and keeps weekly off first', () => {
    const punches = [{ punchedAt: '2026-04-06T12:00:00+05:30' }, { punchedAt: '2026-04-06T15:00:00+05:30' }];
    const day = calculateAttendanceDay({ date: '2026-04-06', shift, punches, holiday: { id: 'h' }, now });
    assert.equal(day.status, 'HOLIDAY');
    assert.equal(day.workedMinutes, 180);
    assert.equal(day.lateMinutes + day.earlyLeaveMinutes + day.scheduledMinutes, 0);
    const sunday = calculateAttendanceDay({ date: '2026-04-05', shift, punches: [], holiday: { id: 'h' }, now });
    assert.equal(sunday.status, 'WEEKLY_OFF');
    assert.equal(sunday.holidayId, 'h');
  });
});

describe('Holidays API', () => {
  let f;
  let other;
  let hr;
  let staff;
  let manager;
  let a;
  let b;

  const add = (date, name = 'Festival') => f.ok('post', '/holidays', { date, name });
  const getLeave = (leave) => f.ok('get', `/leaves/${leave.id}`);

  before(async () => {
    await connectDatabase();
    f = await createCompanyFixture(app);
    other = await createCompanyFixture(app);
    hr = await f.user('HR');
    staff = await f.user('EMPLOYEE');
    manager = await f.user('MANAGER');
    a = await f.employee({ balance: 30, login: staff });
    b = await f.employee({ balance: 30 });
  });

  after(async () => {
    await f?.destroy();
    await other?.destroy();
    await disconnectDatabase();
  });

  it('validates input and enforces roles', async () => {
    assert.equal((await request(app).get('/api/v1/holidays/status')).status, 200);
    assert.equal((await request(app).get('/api/v1/holidays')).status, 401);
    assert.equal((await f.api('get', '/holidays', f.platform)).status, 403);

    for (const body of [
      {},
      { date: '2026-02-30', name: 'Bad' },
      { date: '1999-01-01', name: 'Old' },
      { date: '2026-05-01', name: ' ' },
      { date: '2026-05-01', name: 'Bad\u0000name' },
      { date: '2026-05-01', name: 'Extra', companyId: other.companyId },
    ]) {
      assert.equal((await f.api('post', '/holidays').send(body)).status, 422, JSON.stringify(body));
    }
    for (const query of ['from=2026-01-01', 'year=2026&from=2026-01-01&to=2026-01-02', 'from=2026-02-01&to=2026-01-01', 'from=2025-01-01&to=2026-12-31']) {
      assert.equal((await f.api('get', `/holidays?${query}`)).status, 422, query);
    }

    const body = { date: '2026-12-25', name: '  Christmas   Day ', description: '' };
    for (const user of [staff, manager]) {
      assert.equal((await f.api('post', '/holidays', user.token).send(body)).status, 403);
    }
    const created = await f.api('post', '/holidays', hr.token).send(body);
    assert.equal(created.status, 201, JSON.stringify(created.body));
    const holiday = created.body.data;
    assert.equal(holiday.name, 'Christmas Day');
    assert.equal(holiday.weekdayName, 'Friday');
    assert.equal(holiday.description, null);

    assert.equal((await f.api('get', `/holidays/${holiday.id}`, staff.token)).status, 200);
    assert.equal((await f.api('patch', `/holidays/${holiday.id}`, manager.token).send({ name: 'Nope' })).status, 403);
    assert.equal((await f.api('delete', `/holidays/${holiday.id}`, staff.token)).status, 403);
    assert.equal((await f.api('patch', `/holidays/${holiday.id}`).send({})).status, 422);
    assert.equal((await f.api('get', '/holidays/nope')).status, 422);
    assert.equal((await f.api('delete', `/holidays/${UNKNOWN_ID}`)).status, 404);

    const list = await f.api('get', '/holidays?year=2026', staff.token);
    assert.equal(list.body.meta.total, 1);
    await f.ok('delete', `/holidays/${holiday.id}`);
    assert.equal((await f.api('get', `/holidays/${holiday.id}`)).status, 404);
  });

  it('allows one holiday per date and isolates companies', async () => {
    const results = await Promise.all([1, 2, 3].map(() => f.api('post', '/holidays').send({ date: '2026-11-10', name: 'Race' })));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
    const holiday = results.find((r) => r.status === 201).body.data;

    assert.equal((await other.api('get', `/holidays/${holiday.id}`)).status, 404);
    assert.equal((await other.api('patch', `/holidays/${holiday.id}`).send({ name: 'Stolen' })).status, 404);
    assert.equal((await other.api('delete', `/holidays/${holiday.id}`)).status, 404);
    assert.equal((await other.ok('get', '/holidays?year=2026')).length, 0);
    await other.ok('post', '/holidays', { date: '2026-11-10', name: 'Theirs' });

    const second = await add('2026-11-11');
    assert.equal((await f.api('patch', `/holidays/${second.id}`).send({ date: '2026-11-10' })).status, 409);
  });

  it('recalculates attendance when a holiday is added, renamed, moved, and removed', async () => {
    await f.punch(a, '2026-04-06', '11:00');
    await f.punch(a, '2026-04-06', '17:00');
    await f.calculate('2026-04-06', '2026-04-07');
    assert.ok((await f.day(a, '2026-04-06')).lateMinutes > 0);

    const holiday = await add('2026-04-06', 'Spring Day');
    assert.equal(holiday.impact.attendanceDaysUpdated, 2);
    let day = await f.day(a, '2026-04-06');
    assert.equal(day.status, 'HOLIDAY');
    assert.equal(day.lateMinutes, 0);
    assert.equal(day.earlyLeaveMinutes, 0);
    assert.equal(day.workedMinutes, 300);
    assert.deepEqual(day.holiday, { id: holiday.id, name: 'Spring Day' });
    assert.equal((await f.day(b, '2026-04-06')).status, 'HOLIDAY');

    const [summary] = await f.ok('get', `/attendance/summary?month=2026-04&employeeId=${a.id}`);
    assert.equal(summary.holidayDays, 1);
    assert.equal(summary.holidayWorkedDays, 1);
    assert.equal((await f.ok('get', '/attendance?from=2026-04-06&to=2026-04-07&status=HOLIDAY')).length, 2);
    assert.equal((await f.ok('get', `/shifts/assignments/current/${a.id}?date=2026-04-06`)).holiday.id, holiday.id);

    await f.ok('patch', `/holidays/${holiday.id}`, { name: 'Renamed' });
    assert.equal((await f.ok('get', `/attendance/${day.id}`)).holiday.name, 'Renamed');

    await f.ok('patch', `/holidays/${holiday.id}`, { date: '2026-04-07' });
    day = await f.day(a, '2026-04-06');
    assert.equal(day.holiday, null);
    assert.ok(day.lateMinutes > 0);
    assert.equal((await f.day(b, '2026-04-07')).status, 'HOLIDAY');

    await f.ok('delete', `/holidays/${holiday.id}`);
    assert.equal((await f.day(b, '2026-04-07')).status, 'ABSENT');

    await add('2026-04-09');
    await f.calculate('2026-04-09');
    assert.equal((await f.day(b, '2026-04-09')).status, 'HOLIDAY');
  });

  it('skips existing holidays in new leave', async () => {
    const leave = await f.leave(a, '2026-04-08', '2026-04-10');
    assert.equal(leave.days, 2);
    assert.deepEqual(leave.chargedDates, ['2026-04-08', '2026-04-10']);
    const blocked = await f.api('post', '/leaves').send(f.leaveBody(b, '2026-04-09'));
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.message, /holiday/);
    await f.ok('post', `/leaves/${leave.id}/cancel`, {}, 200);
  });

  it('refunds and re-charges leave days', async () => {
    const approved = await f.leave(a, '2026-05-04', '2026-05-06', { approve: true });
    const pending = await f.leave(b, '2026-05-04', '2026-05-06');

    const holiday = await add('2026-05-05');
    assert.equal(holiday.impact.leaveRequestsAdjusted, 2);
    assert.equal((await getLeave(approved)).days, 2);
    assert.equal((await f.balance(a)).used, 2);
    assert.equal((await f.balance(b)).pending, 2);
    const day = await f.day(a, '2026-05-05');
    assert.equal(day.status, 'HOLIDAY');
    assert.equal(day.leaveRequestId, null);

    const moved = await f.ok('patch', `/holidays/${holiday.id}`, { date: '2026-05-06' });
    assert.equal(moved.impact.leaveChanges[0].balanceChange, 0);
    assert.deepEqual((await getLeave(approved)).chargedDates, ['2026-05-04', '2026-05-05']);
    assert.equal((await f.day(a, '2026-05-05')).status, 'LEAVE');

    await f.ok('post', `/leaves/${pending.id}/approve`, {}, 200);
    assert.equal((await f.balance(b)).used, 2);

    await f.ok('delete', `/holidays/${holiday.id}`);
    assert.equal((await getLeave(approved)).days, 3);
    assert.equal((await f.balance(a)).used, 3);
    assert.equal((await f.day(a, '2026-05-06')).status, 'LEAVE');

    await f.ok('post', `/leaves/${approved.id}/cancel`, {}, 200);
    await f.ok('post', `/leaves/${pending.id}/cancel`, {}, 200);
    assert.equal((await f.balance(a)).available, 30);
    assert.equal((await f.balance(b)).available, 30);
  });

  it('cancels leave that has no working day left', async () => {
    const full = await f.leave(a, '2026-06-01', '2026-06-01', { approve: true });
    const half = await f.leave(b, '2026-06-01', '2026-06-01', { dayPart: 'FIRST_HALF' });
    const holiday = await add('2026-06-01', 'Founders Day');
    assert.equal(holiday.impact.leaveRequestsCancelled, 2);
    const cancelled = await getLeave(full);
    assert.equal(cancelled.status, 'CANCELLED');
    assert.match(cancelled.cancellationReason, /Founders Day/);
    assert.equal((await getLeave(half)).status, 'CANCELLED');
    assert.equal((await f.balance(a)).used, 0);
    assert.equal((await f.balance(b)).pending, 0);

    await f.ok('delete', `/holidays/${holiday.id}`);
    assert.equal((await getLeave(full)).status, 'CANCELLED');
    assert.equal((await f.day(a, '2026-06-01')).status, 'ABSENT');
  });

  it('adjusts unpaid leave without a balance', async () => {
    const leave = await f.leave(a, '2026-06-08', '2026-06-09', { leaveTypeId: f.unpaid.id });
    const holiday = await add('2026-06-08');
    assert.equal((await getLeave(leave)).days, 1);
    assert.equal(holiday.impact.leaveChanges[0].balanceChange, 0);
    await f.ok('post', `/leaves/${leave.id}/cancel`, {}, 200);
  });

  it('refuses removal without enough balance and changes nothing', async () => {
    const c = await f.employee({ balance: 2 });
    const holiday = await add('2026-07-07');
    const leave = await f.leave(c, '2026-07-06', '2026-07-08', { approve: true });
    const refused = await f.api('delete', `/holidays/${holiday.id}`);
    assert.equal(refused.status, 409, JSON.stringify(refused.body));
    assert.equal(refused.body.details.leaveRequests[0].missingDays, 1);
    assert.equal((await getLeave(leave)).days, 2);
    assert.equal((await f.day(c, '2026-07-07')).status, 'HOLIDAY');

    await f.allocate(c, 3);
    await f.ok('delete', `/holidays/${holiday.id}`);
    assert.equal((await f.balance(c)).used, 3);
  });

  it('stays consistent when leave and a holiday arrive together', async () => {
    const [leaveRes, holidayRes] = await Promise.all([
      f.api('post', '/leaves').send(f.leaveBody(a, '2026-08-03', '2026-08-04')),
      f.api('post', '/holidays').send({ date: '2026-08-03', name: 'Together' }),
    ]);
    assert.equal(leaveRes.status, 201);
    assert.equal(holidayRes.status, 201);
    assert.equal((await getLeave(leaveRes.body.data)).days, 1);
    assert.equal((await f.balance(a)).pending, 1);
  });

  it('freezes holidays in closed months', async () => {
    const holiday = await add('2026-03-10');
    const open = await add('2026-09-10');
    await f.leave(a, '2026-03-30', '2026-04-02', { approve: true });
    await f.ok('post', '/months/2026-03/close', {}, 200);

    assert.equal((await f.api('post', '/holidays').send({ date: '2026-03-11', name: 'Late' })).status, 409);
    assert.equal((await f.api('patch', `/holidays/${holiday.id}`).send({ name: 'Late' })).status, 409);
    assert.equal((await f.api('patch', `/holidays/${holiday.id}`).send({ date: '2026-09-11' })).status, 409);
    assert.equal((await f.api('patch', `/holidays/${open.id}`).send({ date: '2026-03-11' })).status, 409);
    assert.equal((await f.api('delete', `/holidays/${holiday.id}`)).status, 409);
    const spanning = await f.api('post', '/holidays').send({ date: '2026-04-01', name: 'Span' });
    assert.equal(spanning.status, 409);
    assert.deepEqual(spanning.body.details.months, ['2026-03']);
    await add('2026-04-15');

    await f.ok('post', '/months/2026-03/reopen', { reason: 'Fix holiday list' }, 200);
    await f.ok('delete', `/holidays/${holiday.id}`);
    assert.equal((await f.day(b, '2026-03-10')).status, 'ABSENT');
  });

  it('protects the holidays table with row-level security', async () => {
    const [row] = await getRequiredPrisma().$queryRaw`
      SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'holidays'
    `;
    assert.deepEqual(row, { enabled: true, forced: true });
  });
});
