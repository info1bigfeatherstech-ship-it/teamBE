const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, authHeader } = require('../helpers/auth');
const { monthsBetween } = require('../../src/modules/months/utils/month-lock');

const BASE = '/api/v1/months';
const RUN = `M${Date.now()}`;
const MONTH = '2026-03';
const WORK_DAY = '2026-03-04';
const NEXT_DAY = '2026-03-05';

const app = createApp();
const tokens = {};
const userIds = [];
let department;
let designation;
let shift;
let employee;
let clType;
let punchId;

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

describe('Month lock helpers', () => {
  it('lists every calendar month in a date range', () => {
    assert.deepEqual(monthsBetween('2026-03-30', '2026-04-02'), ['2026-03', '2026-04']);
    assert.deepEqual(monthsBetween('2026-12-31', '2027-01-01'), ['2026-12', '2027-01']);
  });
});

describe('Months API', () => {
  before(async () => {
    await connectDatabase();
    tokens.ADMIN = (await loginAsAdmin(app)).accessToken;
    for (const role of ['HR', 'MANAGER', 'EMPLOYEE']) {
      const session = await loginAsRole(app, role);
      tokens[role] = session.accessToken;
      userIds.push(session.user.id);
    }

    department = await create('/organization/departments', { name: `Month Dept ${RUN}`, code: `${RUN}_DEPT` });
    designation = await create('/organization/designations', { name: `Month Role ${RUN}`, code: `${RUN}_DES` });
    shift = await create('/shifts', {
      name: `Month Shift ${RUN}`,
      code: `${RUN}_DAY`,
      startTime: '09:30',
      endTime: '18:30',
      graceMinutes: 10,
      breakMinutes: 60,
      weeklyOffDays: [0],
    });
    employee = await create('/employees', {
      employeeCode: `${RUN}-1`,
      firstName: 'Month',
      lastName: 'Worker',
      email: `month.${RUN}@teamcentro.local`.toLowerCase(),
      departmentId: department.id,
      designationId: designation.id,
      dateOfJoining: '2026-03-02',
      employmentType: 'FULL_TIME',
    });
    await create('/shifts/assignments', {
      employeeId: employee.id,
      shiftId: shift.id,
      effectiveFrom: '2026-03-02',
    });

    const types = await api('get', '/leaves/types').query({ pageSize: 100, isActive: true });
    assert.equal(types.status, 200, JSON.stringify(types.body));
    clType = types.body.data.find((row) => row.code === 'CL');
    assert.ok(clType);
    const balance = await api('put', '/leaves/balances').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      year: 2026,
      allocated: 4,
    });
    assert.equal(balance.status, 200, JSON.stringify(balance.body));
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    await prisma.attendanceMonth.deleteMany({ where: { month: MONTH } });
    const own = { employee: { employeeCode: { startsWith: RUN } } };
    await prisma.punchCorrection.deleteMany({ where: own });
    await prisma.attendanceDay.deleteMany({ where: own });
    await prisma.leaveRequest.deleteMany({ where: own });
    await prisma.leaveBalance.deleteMany({ where: own });
    await prisma.punch.deleteMany({ where: own });
    await prisma.employeeShiftAssignment.deleteMany({ where: own });
    await prisma.employee.deleteMany({ where: { employeeCode: { startsWith: RUN } } });
    await prisma.shift.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.department.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.designation.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await disconnectDatabase();
  });

  it('exposes a public status route and rejects unauthenticated access', async () => {
    const status = await request(app).get(`${BASE}/status`);
    assert.equal(status.status, 200);
    assert.equal((await request(app).get(BASE)).status, 401);
    assert.equal((await request(app).post(`${BASE}/${MONTH}/close`).send({})).status, 401);
  });

  it('lets ADMIN and HR read months and blocks manager and employee', async () => {
    const list = await send('get', '').query({ year: 2026 });
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.data.length, 12);
    const march = list.body.data.find((row) => row.month === MONTH);
    assert.equal(march.status, 'READY');
    assert.equal(march.storedStatus, 'OPEN');

    assert.equal((await send('get', `/${MONTH}`)).status, 200);
    assert.equal((await send('get', '', 'HR').query({ year: 2026 })).status, 200);
    assert.equal((await send('get', '', 'MANAGER')).status, 403);
    assert.equal((await send('get', '', 'EMPLOYEE')).status, 403);
    assert.equal((await send('get', '/2026-13')).status, 422);
  });

  it('refuses to close the current or a future month', async () => {
    const today = require('../../src/modules/shifts/utils/shift-time').todayInCompany();
    const [year, month] = today.split('-').map(Number);
    const nextMonth = new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7);
    const current = await send('post', `/${today.slice(0, 7)}/close`).send({});
    assert.equal(current.status, 409, JSON.stringify(current.body));
    const future = await send('post', `/${nextMonth}/close`).send({});
    assert.equal(future.status, 409, JSON.stringify(future.body));
    assert.equal((await send('post', `/${MONTH}/reopen`).send({ reason: 'Need to fix punches' })).status, 409);
  });

  it('blocks close while a leave request or missing punch remains', async () => {
    const leave = await api('post', '/leaves').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      from: WORK_DAY,
      to: WORK_DAY,
      reason: 'Family function',
    });
    assert.equal(leave.status, 201, JSON.stringify(leave.body));

    const blockedLeave = await send('post', `/${MONTH}/close`).send({ note: 'Trying early' });
    assert.equal(blockedLeave.status, 409, JSON.stringify(blockedLeave.body));
    assert.ok(blockedLeave.body.details.blockers.pendingLeaves.count >= 1);

    const cancelled = await api('post', `/leaves/${leave.body.data.id}/cancel`).send({});
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));

    const punch = await api('post', '/punches').send({
      employeeCode: employee.employeeCode,
      punchedAt: `${WORK_DAY}T09:32:00+05:30`,
      method: 'FINGERPRINT',
      source: 'SIMULATOR',
    });
    assert.equal(punch.status, 201, JSON.stringify(punch.body));
    punchId = punch.body.data.id;

    const blockedPunch = await send('post', `/${MONTH}/close`).send({});
    assert.equal(blockedPunch.status, 409, JSON.stringify(blockedPunch.body));
    assert.ok(blockedPunch.body.details.blockers.missingPunches.count >= 1);
  });

  it('closes a clean ended month and then freezes writes', async () => {
    const correction = await api('post', '/corrections/add').send({
      employeeId: employee.id,
      punchedAt: `${WORK_DAY}T18:30:00+05:30`,
      reason: 'Missed checkout on the machine',
    });
    assert.equal(correction.status, 201, JSON.stringify(correction.body));

    const closed = await send('post', `/${MONTH}/close`, 'HR').send({ note: 'March attendance frozen' });
    assert.equal(closed.status, 200, JSON.stringify(closed.body));
    assert.equal(closed.body.data.status, 'CLOSED');
    assert.equal(closed.body.data.storedStatus, 'CLOSED');
    assert.equal(closed.body.data.closeNote, 'March attendance frozen');
    assert.equal(closed.body.data.blockers, null);

    assert.equal((await send('post', `/${MONTH}/close`).send({})).status, 409);

    const punch = await api('post', '/punches').send({
      employeeCode: employee.employeeCode,
      punchedAt: `${NEXT_DAY}T09:32:00+05:30`,
      method: 'FINGERPRINT',
      source: 'SIMULATOR',
    });
    assert.equal(punch.status, 409, JSON.stringify(punch.body));
    assert.match(punch.body.message, /closed/);

    const add = await api('post', '/corrections/add').send({
      employeeId: employee.id,
      punchedAt: `${NEXT_DAY}T09:32:00+05:30`,
      reason: 'Trying to add after close',
    });
    assert.equal(add.status, 409, JSON.stringify(add.body));

    const ignore = await api('post', '/corrections/ignore').send({
      punchId,
      reason: 'Trying to ignore after close',
    });
    assert.equal(ignore.status, 409, JSON.stringify(ignore.body));

    const leave = await api('post', '/leaves').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      from: NEXT_DAY,
      to: NEXT_DAY,
      reason: 'Trying leave after close',
    });
    assert.equal(leave.status, 409, JSON.stringify(leave.body));

    const calculate = await api('post', '/attendance/calculate').send({
      from: '2026-03-01',
      to: '2026-03-31',
      employeeId: employee.id,
    });
    assert.equal(calculate.status, 409, JSON.stringify(calculate.body));

    const aprilPunch = await api('post', '/punches').send({
      employeeCode: employee.employeeCode,
      punchedAt: '2026-04-01T09:32:00+05:30',
      method: 'FINGERPRINT',
      source: 'SIMULATOR',
    });
    assert.equal(aprilPunch.status, 201, JSON.stringify(aprilPunch.body));

    const read = await api('get', '/attendance').query({
      employeeId: employee.id,
      from: WORK_DAY,
      to: WORK_DAY,
    });
    assert.equal(read.status, 200, JSON.stringify(read.body));
    assert.equal(read.body.data[0].status, 'PRESENT');

    assert.equal((await send('post', `/${MONTH}/reopen`, 'HR').send({ reason: 'Need a correction' })).status, 403);
    assert.equal((await send('post', `/${MONTH}/reopen`).send({ reason: 'no' })).status, 422);
  });

  it('lets ADMIN reopen a closed month with a reason', async () => {
    const reopened = await send('post', `/${MONTH}/reopen`).send({ reason: 'Checkout correction needed' });
    assert.equal(reopened.status, 200, JSON.stringify(reopened.body));
    assert.equal(reopened.body.data.status, 'READY');
    assert.equal(reopened.body.data.storedStatus, 'OPEN');
    assert.equal(reopened.body.data.reopenReason, 'Checkout correction needed');

    const punch = await api('post', '/punches').send({
      employeeCode: employee.employeeCode,
      punchedAt: `${NEXT_DAY}T09:32:00+05:30`,
      method: 'FINGERPRINT',
      source: 'SIMULATOR',
    });
    assert.equal(punch.status, 201, JSON.stringify(punch.body));
  });
});
