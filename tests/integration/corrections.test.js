const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, authHeader } = require('../helpers/auth');

const BASE = '/api/v1/corrections';
const RUN = `C${Date.now()}`;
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

function createEmployee(suffix, overrides = {}) {
  return create('/employees', {
    employeeCode: `${RUN}-${suffix}`,
    firstName: 'Correction',
    lastName: 'Worker',
    email: `corr.${suffix}.${RUN}@teamcentro.local`.toLowerCase(),
    departmentId: department.id,
    designationId: designation.id,
    dateOfJoining: '2026-04-01',
    employmentType: 'FULL_TIME',
    ...overrides,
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
  const response = await api('get', '/attendance').query({ employeeId: worker.id, from: date, to: date });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data[0];
}

describe('Punch corrections API', () => {
  before(async () => {
    await connectDatabase();
    tokens.ADMIN = (await loginAsAdmin(app)).accessToken;
    for (const role of ['HR', 'MANAGER', 'EMPLOYEE']) {
      const session = await loginAsRole(app, role);
      tokens[role] = session.accessToken;
      users[role] = session.user;
      userIds.push(session.user.id);
    }

    department = await create('/organization/departments', { name: `Corr Dept ${RUN}`, code: `${RUN}_DEPT` });
    designation = await create('/organization/designations', { name: `Corr Role ${RUN}`, code: `${RUN}_DES` });
    shift = await create('/shifts', {
      name: `Corr Shift ${RUN}`,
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
    assert.equal((await request(app).post(`${BASE}/add`).send({})).status, 401);
  });

  it('adds a missing punch and recalculates attendance', async () => {
    await punch(employee, '2026-04-01T09:30:00');
    assert.equal((await dayOf(employee, '2026-04-01')).status, 'MISSING_PUNCH');

    const added = await send('post', '/add').send({
      employeeId: employee.id,
      punchedAt: '2026-04-01T18:30:00+05:30',
      reason: 'Forgot checkout punch',
    });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.data.type, 'ADD');
    assert.equal(added.body.data.previousStatus, 'MISSING_PUNCH');
    assert.equal(added.body.data.newStatus, 'PRESENT');
    assert.equal(added.body.data.punch.source, 'MANUAL');
    assert.equal(added.body.data.punch.method, 'MANUAL');
    assert.equal(added.body.data.punch.isIgnored, false);
    assert.equal(added.body.data.createdBy.id, (await loginAsAdmin(app)).user.id);

    const day = await dayOf(employee, '2026-04-01');
    assert.equal(day.status, 'PRESENT');
    assert.equal(day.checkOutTime, '18:30');

    const listed = await send('get', '').query({ employeeId: employee.id, type: 'ADD' });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.data[0].id, added.body.data.id);

    const fetched = await send('get', `/${added.body.data.id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.data.reason, 'Forgot checkout punch');
  });

  it('ignores a wrong punch and can restore it', async () => {
    const first = await punch(employee, '2026-04-02T09:30:00');
    const extra = await punch(employee, '2026-04-02T11:00:00');
    await punch(employee, '2026-04-02T18:30:00');
    assert.equal((await dayOf(employee, '2026-04-02')).punchCount, 3);

    const ignored = await send('post', '/ignore', 'HR').send({
      punchId: extra.id,
      reason: 'Test punch recorded twice',
    });
    assert.equal(ignored.status, 201, JSON.stringify(ignored.body));
    assert.equal(ignored.body.data.type, 'IGNORE');
    assert.equal(ignored.body.data.punch.isIgnored, true);
    assert.equal((await dayOf(employee, '2026-04-02')).punchCount, 2);

    const timeline = await api('get', `/attendance/${(await dayOf(employee, '2026-04-02')).id}`);
    assert.equal(timeline.body.data.punchTimeline.some((entry) => entry.punchId === extra.id), false);
    assert.equal(timeline.body.data.punchTimeline[0].punchId, first.id);

    const ignoredList = await api('get', '/punches').query({ employeeId: employee.id, isIgnored: 'true' });
    assert.equal(ignoredList.body.data.length, 1);
    assert.equal(ignoredList.body.data[0].id, extra.id);

    assert.equal((await send('post', '/ignore').send({ punchId: extra.id, reason: 'Again ignore this' })).status, 409);

    const restored = await send('post', '/restore').send({
      punchId: extra.id,
      reason: 'Punch was valid after all',
    });
    assert.equal(restored.status, 201, JSON.stringify(restored.body));
    assert.equal(restored.body.data.type, 'RESTORE');
    assert.equal(restored.body.data.punch.isIgnored, false);
    assert.equal((await dayOf(employee, '2026-04-02')).punchCount, 3);
    assert.equal((await send('post', '/restore').send({ punchId: extra.id, reason: 'Restore again please' })).status, 409);
  });

  it('validates input and rejects unsafe corrections', async () => {
    const missingReason = await send('post', '/add').send({
      employeeId: employee.id,
      punchedAt: '2026-04-03T09:30:00+05:30',
      reason: 'no',
    });
    assert.equal(missingReason.status, 422);
    assert.ok(missingReason.body.details.fieldErrors.reason);

    const noTimezone = await send('post', '/add').send({
      employeeId: employee.id,
      punchedAt: '2026-04-03T09:30:00',
      reason: 'Forgot morning punch',
    });
    assert.equal(noTimezone.status, 422);

    const future = await send('post', '/add').send({
      employeeId: employee.id,
      punchedAt: '2099-01-01T09:30:00+05:30',
      reason: 'Cannot add a future punch',
    });
    assert.equal(future.status, 409);

    const beforeJoin = await send('post', '/add').send({
      employeeId: employee.id,
      punchedAt: '2026-03-31T09:30:00+05:30',
      reason: 'Before the joining date',
    });
    assert.equal(beforeJoin.status, 409);

    assert.equal((await send('post', '/add').send({
      employeeId: UNKNOWN_ID,
      punchedAt: '2026-04-03T09:30:00+05:30',
      reason: 'Unknown employee punch',
    })).status, 404);

    const unassigned = await createEmployee(2);
    const noShift = await send('post', '/add').send({
      employeeId: unassigned.id,
      punchedAt: '2026-04-03T09:30:00+05:30',
      reason: 'No shift assigned yet',
    });
    assert.equal(noShift.status, 409);

    await punch(employee, '2026-04-03T09:30:00');
    const duplicate = await send('post', '/add').send({
      employeeId: employee.id,
      punchedAt: '2026-04-03T09:30:00+05:30',
      reason: 'Duplicate of existing time',
    });
    assert.equal(duplicate.status, 201);
    const again = await send('post', '/add').send({
      employeeId: employee.id,
      punchedAt: '2026-04-03T09:30:00+05:30',
      reason: 'Duplicate of existing time',
    });
    assert.equal(again.status, 409);

    assert.equal((await send('post', '/ignore').send({ punchId: UNKNOWN_ID, reason: 'Missing punch id' })).status, 404);
    assert.equal((await send('get', `/${UNKNOWN_ID}`)).status, 404);
    assert.equal((await send('get', '/not-a-uuid')).status, 422);
    assert.equal((await send('get', '').query({ from: '2026-04-05', to: '2026-04-01' })).status, 422);
  });

  it('keeps a night-shift checkout on the previous shift date', async () => {
    const nightShift = await create('/shifts', {
      name: `Corr Night ${RUN}`,
      code: `${RUN}_NIGHT`,
      startTime: '22:00',
      endTime: '06:00',
      weeklyOffDays: [],
    });
    const worker = await createEmployee(3);
    await create('/shifts/assignments', {
      employeeId: worker.id,
      shiftId: nightShift.id,
      effectiveFrom: '2026-04-01',
    });
    await punch(worker, '2026-04-02T22:10:00');
    const added = await send('post', '/add').send({
      employeeId: worker.id,
      punchedAt: '2026-04-03T06:05:00+05:30',
      reason: 'Forgot night checkout',
    });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    assert.equal(added.body.data.shiftDate, '2026-04-02');
    assert.equal((await dayOf(worker, '2026-04-02')).checkOutTime, '06:05');
  });

  it('shows employees only their own corrections', async () => {
    assert.equal((await send('get', '/me', 'EMPLOYEE')).status, 404);

    await getRequiredPrisma().employee.update({
      where: { id: employee.id },
      data: { userId: users.EMPLOYEE.id },
    });

    const mine = await send('get', '/me', 'EMPLOYEE');
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.ok(mine.body.data.length >= 1);
    assert.ok(mine.body.data.every((row) => row.employeeId === employee.id));

    const own = await send('get', `/me/${mine.body.data[0].id}`, 'EMPLOYEE');
    assert.equal(own.status, 200);

    const other = await getRequiredPrisma().punchCorrection.findFirst({
      where: { employee: { employeeCode: `${RUN}-3` } },
    });
    assert.equal((await send('get', `/me/${other.id}`, 'EMPLOYEE')).status, 404);
    assert.equal((await send('get', '', 'EMPLOYEE')).status, 403);
    assert.equal((await send('post', '/add', 'EMPLOYEE').send({
      employeeId: employee.id,
      punchedAt: '2026-04-06T09:30:00+05:30',
      reason: 'Employee cannot correct',
    })).status, 403);
  });

  for (const [role, { read, write }] of Object.entries({
    HR: { read: 200, write: 201 },
    MANAGER: { read: 200, write: 403 },
    EMPLOYEE: { read: 403, write: 403 },
  })) {
    it(`gives ${role} only its own permissions`, async () => {
      assert.equal((await send('get', '', role)).status, read);
      const written = await send('post', '/add', role).send({
        employeeId: employee.id,
        punchedAt: `2026-04-0${role === 'HR' ? 7 : role === 'MANAGER' ? 8 : 9}T09:30:00+05:30`,
        reason: `${role} permission check`,
      });
      assert.equal(written.status, write);
    });
  }
});
