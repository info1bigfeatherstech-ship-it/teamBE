const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, authHeader } = require('../helpers/auth');
const { calculateAttendanceDay, buildPunchTimeline, monthRange } = require('../../src/modules/attendance/utils/attendance-calculator');
const { resolveShiftDate } = require('../../src/modules/punches/utils/punch-time');
const attendanceService = require('../../src/modules/attendance/services/attendance.service');
const { todayInCompany, addDays } = require('../../src/modules/shifts/utils/shift-time');

const BASE = '/api/v1/attendance';
const RUN = `A${Date.now()}`;
const UNKNOWN_ID = '11111111-1111-4111-8111-111111111111';

const app = createApp();
const tokens = {};
const users = {};
const userIds = [];
let department;
let designation;
let shift;
let employee;

function api(method, path, role = 'ADMIN') {
  return request(app)[method](`/api/v1${path}`).set(authHeader(tokens[role]));
}

function send(method, path, role = 'ADMIN') {
  return request(app)[method](`${BASE}${path}`).set(authHeader(tokens[role]));
}

async function create(path, body) {
  const response = await api('post', path).send(body);
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data;
}

function createEmployee(suffix) {
  return create('/employees', {
    employeeCode: `${RUN}-${suffix}`,
    firstName: 'Attendance',
    lastName: 'Worker',
    email: `att.${suffix}.${RUN}@teamcentro.local`.toLowerCase(),
    departmentId: department.id,
    designationId: designation.id,
    dateOfJoining: '2026-04-01',
    employmentType: 'FULL_TIME',
  });
}

function punch(worker, punchedAt) {
  return create('/punches', {
    employeeCode: worker.employeeCode,
    punchedAt: `${punchedAt}+05:30`,
    method: 'FINGERPRINT',
    source: 'SIMULATOR',
  });
}

async function dayOf(worker, date) {
  const response = await send('get', '').query({ employeeId: worker.id, from: date, to: date });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data[0];
}

const policy = { fullDayPercent: 75, halfDayPercent: 40 };
const dayShift = {
  id: 'shift',
  startTime: '09:30',
  endTime: '18:30',
  graceMinutes: 10,
  breakMinutes: 60,
  weeklyOffDays: [0],
};

function calc(times, { date = '2026-04-02', shiftDef = dayShift, now = '2026-04-10T00:00:00' } = {}) {
  return calculateAttendanceDay({
    date,
    shift: shiftDef,
    punches: times.map((time) => ({ punchedAt: new Date(`${time}+05:30`) })),
    now: new Date(`${now}+05:30`),
    policy,
  });
}

describe('Attendance calculation rules', () => {
  it('marks a full day present and deducts the break', () => {
    const day = calc(['2026-04-02T09:25:00', '2026-04-02T18:30:00']);
    assert.equal(day.status, 'PRESENT');
    assert.equal(day.scheduledMinutes, 480);
    assert.equal(day.workedMinutes, 485);
    assert.equal(day.lateMinutes, 0);
    assert.equal(day.earlyLeaveMinutes, 0);
  });

  it('applies grace before counting late minutes', () => {
    assert.equal(calc(['2026-04-02T09:40:00', '2026-04-02T18:30:00']).lateMinutes, 0);
    assert.equal(calc(['2026-04-02T09:45:00', '2026-04-02T18:30:00']).lateMinutes, 15);
  });

  it('classifies half day, short day, and early leave', () => {
    const half = calc(['2026-04-02T09:30:00', '2026-04-02T14:30:00']);
    assert.equal(half.status, 'HALF_DAY');
    assert.equal(half.workedMinutes, 240);
    assert.equal(half.earlyLeaveMinutes, 240);

    const short = calc(['2026-04-02T09:30:00', '2026-04-02T11:00:00']);
    assert.equal(short.status, 'ABSENT');
    assert.equal(short.workedMinutes, 90);
  });

  it('treats a single or repeated tap as a missing punch', () => {
    assert.equal(calc(['2026-04-02T09:30:00']).status, 'MISSING_PUNCH');
    const tap = calc(['2026-04-02T09:30:00', '2026-04-02T09:30:20']);
    assert.equal(tap.status, 'MISSING_PUNCH');
    assert.equal(tap.checkOutAt, null);
    assert.equal(tap.punchCount, 2);
  });

  it('keeps a running shift in progress and skips one that has not started', () => {
    assert.equal(calc([], { now: '2026-04-02T08:00:00' }), null);
    assert.equal(calc([], { now: '2026-04-02T11:00:00' }).status, 'IN_PROGRESS');
    const lunch = calc(['2026-04-02T09:30:00', '2026-04-02T13:00:00'], { now: '2026-04-02T14:00:00' });
    assert.equal(lunch.status, 'IN_PROGRESS');
    assert.equal(lunch.earlyLeaveMinutes, 0);
    assert.equal(calc([], { now: '2026-04-02T18:30:00' }).status, 'ABSENT');
  });

  it('sets check-out only once the shift has ended', () => {
    const times = ['2026-04-02T09:32:00', '2026-04-02T13:30:00'];
    const running = calc(times, { now: '2026-04-02T18:29:59' });
    assert.equal(running.isFinalized, false);
    assert.equal(running.checkOutAt, null);
    assert.equal(running.lastPunchAt.toISOString(), new Date('2026-04-02T13:30:00+05:30').toISOString());
    assert.equal(running.shiftEndsAt.toISOString(), new Date('2026-04-02T18:30:00+05:30').toISOString());
    assert.equal(running.workedMinutes, 238);

    const ended = calc(times, { now: '2026-04-02T18:30:00' });
    assert.equal(ended.isFinalized, true);
    assert.equal(ended.checkOutAt.toISOString(), ended.lastPunchAt.toISOString());

    const empty = calc([], { now: '2026-04-02T11:00:00' });
    assert.equal(empty.lastPunchAt, null);
    assert.equal(empty.checkOutAt, null);

    const offRunning = calc(['2026-04-05T11:00:00', '2026-04-05T15:00:00'], {
      date: '2026-04-05',
      now: '2026-04-05T16:00:00',
    });
    assert.equal(offRunning.status, 'WEEKLY_OFF');
    assert.equal(offRunning.isFinalized, false);
    assert.equal(offRunning.checkOutAt, null);
  });

  it('marks approved full-day and half-day leave when there is no punch', () => {
    const full = calculateAttendanceDay({
      date: '2026-04-02',
      shift: dayShift,
      punches: [],
      leave: { id: 'leave-1', dayPart: 'FULL' },
      now: new Date('2026-04-10T00:00:00+05:30'),
      policy,
    });
    assert.equal(full.status, 'LEAVE');
    assert.equal(full.leaveRequestId, 'leave-1');
    assert.equal(full.leaveDayPart, 'FULL');
    assert.equal(full.earlyLeaveMinutes, 0);

    const half = calculateAttendanceDay({
      date: '2026-04-02',
      shift: dayShift,
      punches: [],
      leave: { id: 'leave-2', dayPart: 'FIRST_HALF' },
      now: new Date('2026-04-10T00:00:00+05:30'),
      policy,
    });
    assert.equal(half.status, 'HALF_DAY');
    assert.equal(half.leaveDayPart, 'FIRST_HALF');

    const shortLeave = calculateAttendanceDay({
      date: '2026-04-02',
      shift: dayShift,
      punches: [],
      leave: { id: 'leave-3', dayPart: 'SHORT' },
      now: new Date('2026-04-10T00:00:00+05:30'),
      policy,
    });
    assert.equal(shortLeave.status, 'SHORT_DAY');
  });

  it('marks a short day only when the company enables that status', () => {
    const punches = ['2026-04-02T09:30:00', '2026-04-02T12:00:00'].map((time) => ({
      punchedAt: new Date(`${time}+05:30`),
    }));
    const now = new Date('2026-04-10T00:00:00+05:30');
    const withoutShort = calculateAttendanceDay({
      date: '2026-04-02',
      shift: dayShift,
      punches,
      now,
      policy,
    });
    assert.equal(withoutShort.status, 'ABSENT');

    const withShort = calculateAttendanceDay({
      date: '2026-04-02',
      shift: dayShift,
      punches,
      now,
      policy: { ...policy, shortDayEnabled: true, shortDayPercent: 25 },
    });
    assert.equal(withShort.status, 'SHORT_DAY');
  });

  it('uses the company break rule, repeat-punch window, and single-punch status', () => {
    const now = new Date('2026-04-10T00:00:00+05:30');
    const punches = ['2026-04-02T09:30:00', '2026-04-02T18:30:00'].map((time) => ({
      punchedAt: new Date(`${time}+05:30`),
    }));
    const always = calculateAttendanceDay({
      date: '2026-04-02',
      shift: dayShift,
      punches,
      now,
      policy: { ...policy, breakRule: 'ALWAYS' },
    });
    assert.equal(always.workedMinutes, 480);

    const never = calculateAttendanceDay({
      date: '2026-04-02',
      shift: dayShift,
      punches,
      now,
      policy: { ...policy, breakRule: 'NEVER' },
    });
    assert.equal(never.workedMinutes, 540);

    const closeTaps = ['2026-04-02T09:30:00', '2026-04-02T09:31:30'].map((time) => ({
      punchedAt: new Date(`${time}+05:30`),
    }));
    assert.equal(
      calculateAttendanceDay({
        date: '2026-04-02',
        shift: dayShift,
        punches: closeTaps,
        now,
        policy: { ...policy, repeatPunchMinutes: 1 },
      }).status,
      'ABSENT'
    );
    assert.equal(
      calculateAttendanceDay({
        date: '2026-04-02',
        shift: dayShift,
        punches: closeTaps,
        now,
        policy: { ...policy, repeatPunchMinutes: 2 },
      }).status,
      'MISSING_PUNCH'
    );

    assert.equal(
      calculateAttendanceDay({
        date: '2026-04-02',
        shift: dayShift,
        punches: [{ punchedAt: new Date('2026-04-02T09:30:00+05:30') }],
        now,
        policy: { ...policy, singlePunchStatus: 'ABSENT' },
      }).status,
      'ABSENT'
    );
  });

  it('credits hourly leave minutes toward a worked day', () => {
    const hourly = calculateAttendanceDay({
      date: '2026-04-02',
      shift: dayShift,
      punches: ['2026-04-02T09:30:00', '2026-04-02T16:30:00'].map((time) => ({
        punchedAt: new Date(`${time}+05:30`),
      })),
      leave: { id: 'leave-4', dayPart: 'HOURLY', hours: 2 },
      now: new Date('2026-04-10T00:00:00+05:30'),
      policy,
    });
    // 09:30-16:30 is 420 minutes, break deducted, plus 2 hours leave credit.
    assert.equal(hourly.workedMinutes, 360);
    assert.equal(hourly.status, 'PRESENT');
  });

  it('records weekly off work without late or early leave', () => {
    const off = calc(['2026-04-05T11:00:00', '2026-04-05T15:00:00'], { date: '2026-04-05' });
    assert.equal(off.status, 'WEEKLY_OFF');
    assert.equal(off.lateMinutes, 0);
    assert.equal(off.earlyLeaveMinutes, 0);
    assert.equal(off.workedMinutes, 240);
  });

  it('calculates a night shift across midnight', () => {
    const night = { ...dayShift, startTime: '22:00', endTime: '06:00', breakMinutes: 30 };
    const day = calc(['2026-04-02T22:20:00', '2026-04-03T05:30:00'], { shiftDef: night });
    assert.equal(day.status, 'PRESENT');
    assert.equal(day.lateMinutes, 20);
    assert.equal(day.earlyLeaveMinutes, 30);
    assert.equal(day.workedMinutes, 400);
  });

  it('keeps a late night-shift checkout on the previous shift date', () => {
    const night = { shift: { startTime: '22:00', endTime: '06:00', crossesMidnight: true } };
    const resolve = (officeTime, todayAssignment = night) =>
      resolveShiftDate({ officeDate: '2026-04-03', officeTime, todayAssignment, yesterdayAssignment: night });
    assert.equal(resolve('06:15').shiftDate, '2026-04-02');
    assert.equal(resolve('21:50').shiftDate, '2026-04-03');
    const early = { shift: { startTime: '07:00', endTime: '15:00', crossesMidnight: false } };
    assert.equal(resolve('06:45', early).shiftDate, '2026-04-03');
  });

  it('builds a punch timeline with gaps', () => {
    const timeline = buildPunchTimeline(
      ['16:45', '09:30', '18:30', '11:00', '16:00'].map((time) => ({
        id: time,
        punchedAt: new Date(`2026-04-02T${time}:00+05:30`),
      })),
      { isFinalized: true }
    );
    assert.deepEqual(
      timeline.map((entry) => [entry.punchId, entry.type, entry.gapMinutes]),
      [
        ['09:30', 'CHECK_IN', null],
        ['11:00', 'MIDDLE', 90],
        ['16:00', 'MIDDLE', 300],
        ['16:45', 'MIDDLE', 45],
        ['18:30', 'CHECK_OUT', 105],
      ]
    );

    assert.deepEqual(buildPunchTimeline([]), []);
    const tap = buildPunchTimeline([
      { id: 'a', punchedAt: new Date('2026-04-02T09:30:00+05:30') },
      { id: 'b', punchedAt: new Date('2026-04-02T09:30:20+05:30') },
    ]);
    assert.deepEqual(tap.map((entry) => entry.type), ['CHECK_IN', 'MIDDLE']);

    const running = buildPunchTimeline(
      ['09:32', '09:50', '13:30'].map((time) => ({ id: time, punchedAt: new Date(`2026-04-02T${time}:00+05:30`) })),
      { isFinalized: false }
    );
    assert.deepEqual(running.map((entry) => entry.type), ['CHECK_IN', 'MIDDLE', 'LATEST']);
  });

  it('builds month ranges', () => {
    assert.deepEqual(monthRange('2028-02'), { from: '2028-02-01', to: '2028-02-29' });
  });
});

describe('Attendance API', () => {
  before(async () => {
    await connectDatabase();
    tokens.ADMIN = (await loginAsAdmin(app)).accessToken;
    for (const role of ['HR', 'MANAGER', 'EMPLOYEE']) {
      const session = await loginAsRole(app, role);
      tokens[role] = session.accessToken;
      users[role] = session.user;
      userIds.push(session.user.id);
    }

    department = await create('/organization/departments', { name: `Att Dept ${RUN}`, code: `${RUN}_DEPT` });
    designation = await create('/organization/designations', { name: `Att Role ${RUN}`, code: `${RUN}_DES` });
    shift = await create('/shifts', {
      name: `Att Shift ${RUN}`,
      code: `${RUN}_DAY`,
      startTime: '09:30',
      endTime: '18:30',
      graceMinutes: 10,
      breakMinutes: 60,
      weeklyOffDays: [0],
    });
    employee = await createEmployee(1);
    await create('/shifts/assignments', { employeeId: employee.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    const own = { employee: { employeeCode: { startsWith: RUN } } };
    await prisma.punchCorrection.deleteMany({ where: own });
    await prisma.attendanceDay.deleteMany({ where: own });
    await prisma.punch.deleteMany({ where: own });
    await prisma.employeeShiftAssignment.deleteMany({ where: own });
    await prisma.employee.deleteMany({ where: { employeeCode: { startsWith: RUN } } });
    await prisma.shift.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.department.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.designation.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await disconnectDatabase();
  });

  it('rejects unauthenticated access', async () => {
    assert.equal((await request(app).get(BASE)).status, 401);
    assert.equal((await request(app).get(`${BASE}/me`)).status, 401);
  });

  it('updates attendance as punches arrive', async () => {
    await punch(employee, '2026-04-01T09:45:00');
    assert.equal((await dayOf(employee, '2026-04-01')).status, 'MISSING_PUNCH');

    await punch(employee, '2026-04-01T18:30:00');
    const day = await dayOf(employee, '2026-04-01');
    assert.equal(day.status, 'PRESENT');
    assert.equal(day.checkInTime, '09:45');
    assert.equal(day.checkOutTime, '18:30');
    assert.equal(day.lastPunchTime, '18:30');
    assert.equal(day.isFinalized, true);
    assert.ok(day.shiftEndsAt);
    assert.equal(day.lateMinutes, 15);
    assert.equal(day.shift.id, shift.id);

    const fetched = await send('get', `/${day.id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.data.employee.id, employee.id);
    assert.deepEqual(
      fetched.body.data.punchTimeline.map((entry) => [entry.time, entry.type, entry.gapMinutes]),
      [
        ['09:45', 'CHECK_IN', null],
        ['18:30', 'CHECK_OUT', 525],
      ]
    );
    assert.equal(day.punchTimeline, undefined);
  });

  it('calculates a range and stays idempotent', async () => {
    await punch(employee, '2026-04-02T09:30:00');
    await punch(employee, '2026-04-02T14:30:00');
    await punch(employee, '2026-04-03T09:30:00');

    const body = { from: '2026-04-01', to: '2026-04-05', employeeId: employee.id };
    const first = await send('post', '/calculate').send(body);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    assert.equal(first.body.data.recordsCalculated, 5);
    assert.deepEqual(first.body.data.failedEmployeeIds, []);

    const [a, b] = await Promise.all([
      send('post', '/calculate').send(body),
      send('post', '/calculate').send(body),
    ]);
    assert.equal(a.status, 200);
    assert.equal(b.status, 200);

    const list = await send('get', '').query({
      employeeId: employee.id,
      from: '2026-04-01',
      to: '2026-04-05',
      sortOrder: 'asc',
    });
    assert.deepEqual(
      list.body.data.map((row) => row.status),
      ['PRESENT', 'HALF_DAY', 'MISSING_PUNCH', 'ABSENT', 'WEEKLY_OFF']
    );

    const absent = await send('get', '').query({
      departmentId: department.id,
      from: '2026-04-01',
      to: '2026-04-05',
      status: 'ABSENT',
    });
    assert.equal(absent.body.data.length, 1);
  });

  it('summarizes a month', async () => {
    const response = await send('get', '/summary').query({ month: '2026-04', departmentId: department.id });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    const [summary] = response.body.data;
    assert.equal(summary.totalDays, 5);
    assert.equal(summary.presentDays, 1.5);
    assert.equal(summary.lateDays, 1);
    assert.equal(summary.lateMinutes, 15);
    assert.equal(summary.counts.ABSENT, 1);
    assert.equal(response.body.meta.to, '2026-04-30');
  });

  it('validates calculation and query input', async () => {
    const future = await send('post', '/calculate').send({ from: addDays(todayInCompany(), 1) });
    assert.equal(future.status, 422);
    assert.ok(future.body.details.fieldErrors.from);

    const long = await send('post', '/calculate').send({ from: '2026-01-01', to: '2026-03-01' });
    assert.equal(long.status, 422);

    const reversed = await send('get', '').query({ from: '2026-04-05', to: '2026-04-01' });
    assert.equal(reversed.status, 422);

    const both = await send('get', '/summary').query({ month: '2026-04', from: '2026-04-01', to: '2026-04-02' });
    assert.equal(both.status, 422);

    const halfRange = await send('get', '/summary').query({ from: '2026-04-01' });
    assert.equal(halfRange.status, 422);

    assert.equal((await send('post', '/calculate').send({ from: '2026-04-01', employeeId: UNKNOWN_ID })).status, 404);
    assert.equal((await send('post', '/calculate').send({ from: '2026-04-01', departmentId: UNKNOWN_ID })).status, 404);
    assert.equal((await send('get', `/${UNKNOWN_ID}`)).status, 404);

    const unassigned = await createEmployee(2);
    const noShift = await send('post', '/calculate').send({ from: '2026-04-01', employeeId: unassigned.id });
    assert.equal(noShift.status, 409);
  });

  it('protects recorded punches from a backdated shift change and refreshes open days', async () => {
    const other = await create('/shifts', {
      name: `Att Other ${RUN}`,
      code: `${RUN}_OTHER`,
      startTime: '10:00',
      endTime: '19:00',
      weeklyOffDays: [6],
    });

    const blocked = await api('post', '/shifts/assignments').send({
      employeeId: employee.id,
      shiftId: other.id,
      effectiveFrom: '2026-04-03',
    });
    assert.equal(blocked.status, 409);

    await create('/shifts/assignments', { employeeId: employee.id, shiftId: other.id, effectiveFrom: '2026-04-04' });
    const moved = await dayOf(employee, '2026-04-04');
    assert.equal(moved.shift.id, other.id);
    assert.equal(moved.status, 'WEEKLY_OFF');

    const sameTiming = await api('patch', `/shifts/${shift.id}`).send({
      name: `Att Renamed ${RUN}`,
      startTime: '09:30',
      weeklyOffDays: [0],
    });
    assert.equal(sameTiming.status, 200, JSON.stringify(sameTiming.body));
  });

  it('does not mark inactive employees absent', async () => {
    const leaver = await createEmployee(3);
    await create('/shifts/assignments', { employeeId: leaver.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
    await punch(leaver, '2026-04-01T09:30:00');
    await api('delete', `/employees/${leaver.id}`);

    const result = await attendanceService.calculate({ from: '2026-04-01', to: '2026-04-03', employeeId: leaver.id });
    assert.equal(result.recordsCalculated, 1);
  });

  it('shows employees only their own attendance', async () => {
    assert.equal((await send('get', '/me', 'EMPLOYEE')).status, 404);

    await getRequiredPrisma().employee.update({
      where: { id: employee.id },
      data: { userId: users.EMPLOYEE.id },
    });

    const mine = await send('get', '/me', 'EMPLOYEE').query({ from: '2026-04-01', to: '2026-04-05' });
    assert.equal(mine.status, 200);
    assert.equal(mine.body.data.length, 5);
    assert.ok(mine.body.data.every((row) => row.employee.id === employee.id));

    const own = await send('get', `/me/${mine.body.data[0].id}`, 'EMPLOYEE');
    assert.equal(own.status, 200, JSON.stringify(own.body));
    assert.ok(Array.isArray(own.body.data.punchTimeline));

    const otherRecord = await getRequiredPrisma().attendanceDay.findFirst({
      where: { employee: { employeeCode: `${RUN}-3` } },
    });
    assert.equal((await send('get', `/me/${otherRecord.id}`, 'EMPLOYEE')).status, 404);
    assert.equal((await send('get', '/me/not-a-uuid', 'EMPLOYEE')).status, 422);

    const summary = await send('get', '/me/summary', 'EMPLOYEE').query({ month: '2026-04' });
    assert.equal(summary.status, 200);
    assert.equal(summary.body.data.totalDays, 5);

    const empty = await send('get', '/me/summary', 'EMPLOYEE').query({ month: '2026-05' });
    assert.equal(empty.status, 200);
    assert.equal(empty.body.data.totalDays, 0);
  });

  it('holds check-out during a running shift and finalizes it after the shift ends', async () => {
    const prisma = getRequiredPrisma();
    const worker = await createEmployee(4);
    await create('/shifts/assignments', { employeeId: worker.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
    await punch(worker, '2026-04-02T09:50:00');
    await punch(worker, '2026-04-02T13:30:00');

    const during = new Date('2026-04-02T14:00:00+05:30');
    const after = new Date('2026-04-02T18:31:00+05:30');
    await attendanceService.calculate({ from: '2026-04-02', employeeId: worker.id }, during);
    const scope = { employeeId: worker.id };

    const early = await attendanceService.finalizeEndedShifts({ now: during, where: scope });
    assert.deepEqual(early, { finalized: 0, failed: 0 });

    // Keep the simulated running shift open while the API reads it with the real clock.
    await prisma.attendanceDay.updateMany({ where: scope, data: { shiftEndsAt: new Date(Date.now() + 3600000) } });
    const open = await dayOf(worker, '2026-04-02');
    assert.equal(open.status, 'IN_PROGRESS');
    assert.equal(open.isFinalized, false);
    assert.equal(open.checkOutAt, null);
    assert.equal(open.checkOutTime, null);
    assert.equal(open.lastPunchTime, '13:30');
    assert.equal(open.workedMinutes, 220);

    const detail = await send('get', `/${open.id}`);
    assert.deepEqual(detail.body.data.punchTimeline.map((entry) => entry.type), ['CHECK_IN', 'LATEST']);

    const pending = (await send('get', '/summary').query({ month: '2026-04', employeeId: worker.id })).body.data[0];
    assert.equal(pending.totalDays, 1);
    assert.equal(pending.pendingDays, 1);
    assert.equal(pending.finalizedDays, 0);
    assert.equal(pending.workedMinutes, 0);
    assert.equal(pending.lateMinutes, 0);
    assert.equal(pending.lateDays, 0);

    await assert.rejects(prisma.attendanceDay.update({ where: { id: open.id }, data: { checkOutAt: new Date() } }));

    await prisma.attendanceDay.update({
      where: { id: open.id },
      data: { shiftEndsAt: new Date('2026-04-02T18:30:00+05:30') },
    });
    const closed = await attendanceService.finalizeEndedShifts({ now: after, where: scope });
    assert.deepEqual(closed, { finalized: 1, failed: 0 });
    assert.deepEqual(await attendanceService.finalizeEndedShifts({ now: after, where: scope }), {
      finalized: 0,
      failed: 0,
    });

    const final = (await send('get', `/${open.id}`)).body.data;
    assert.equal(final.isFinalized, true);
    assert.equal(final.status, 'HALF_DAY');
    assert.equal(final.checkOutTime, '13:30');
    assert.deepEqual(final.punchTimeline.map((entry) => entry.type), ['CHECK_IN', 'CHECK_OUT']);

    const summary = (await send('get', '/summary').query({ month: '2026-04', employeeId: worker.id })).body.data[0];
    assert.equal(summary.finalizedDays, 1);
    assert.equal(summary.pendingDays, 0);
    assert.equal(summary.workedMinutes, 220);
    assert.equal(summary.lateMinutes, 20);

    await attendanceService.calculate({ from: '2026-04-02', employeeId: worker.id }, during);
    assert.equal((await send('get', `/${open.id}`)).body.data.isFinalized, true);
    await attendanceService.calculate({ from: '2026-04-02', employeeId: worker.id }, during);
    assert.equal((await dayOf(worker, '2026-04-02')).isFinalized, true);
  });

  it('drops an empty open day of a deactivated employee when finalizing', async () => {
    const prisma = getRequiredPrisma();
    const worker = await createEmployee(5);
    await create('/shifts/assignments', { employeeId: worker.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
    await attendanceService.calculate(
      { from: '2026-04-02', employeeId: worker.id },
      new Date('2026-04-02T12:00:00+05:30')
    );
    assert.equal(await prisma.attendanceDay.count({ where: { employeeId: worker.id } }), 1);
    assert.equal((await api('delete', `/employees/${worker.id}`)).status, 200);

    const result = await attendanceService.finalizeEndedShifts({
      now: new Date('2026-04-02T19:00:00+05:30'),
      where: { employeeId: worker.id },
    });
    assert.deepEqual(result, { finalized: 1, failed: 0 });
    assert.equal(await prisma.attendanceDay.count({ where: { employeeId: worker.id } }), 0);
  });

  it('keeps finalizing other employees when one fails', async (t) => {
    const attendanceModel = require('../../src/modules/attendance/models/attendance.model');
    t.mock.method(attendanceModel, 'findDueForFinalization', async () => [
      { id: 'a', employeeId: 'broken', date: new Date('2026-04-02') },
      { id: 'b', employeeId: 'healthy', date: new Date('2026-04-02') },
    ]);
    t.mock.method(attendanceModel, 'finalizeEmployeeDays', async (employeeId) => {
      if (employeeId === 'broken') {
        throw new Error('simulated failure');
      }
      return { finalized: 1, pending: 0 };
    });
    assert.deepEqual(await attendanceService.finalizeEndedShifts(), { finalized: 1, failed: 1 });

    t.mock.method(attendanceModel, 'findDueForFinalization', async () => {
      throw new Error('database unavailable');
    });
    await assert.doesNotReject(attendanceService.refreshEndedShifts({}));
  });

  for (const [role, { read, write }] of Object.entries({
    HR: { read: 200, write: 200 },
    MANAGER: { read: 200, write: 403 },
    EMPLOYEE: { read: 403, write: 403 },
  })) {
    it(`gives ${role} only its own permissions`, async () => {
      assert.equal((await send('get', '', role)).status, read);
      assert.equal((await send('get', '/summary', role)).status, read);
      const calculated = await send('post', '/calculate', role).send({ from: '2026-04-01', employeeId: employee.id });
      assert.equal(calculated.status, write);
    });
  }
});
