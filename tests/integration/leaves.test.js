const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, login, authHeader } = require('../helpers/auth');
const { countLeaveDays, halfDaysConflict } = require('../../src/modules/leaves/utils/leave-days');

const BASE = '/api/v1/leaves';
const RUN = `L${Date.now()}`;
const UNKNOWN_ID = '11111111-1111-4111-8111-111111111111';
const TEMPORARY_PASSWORD = 'Temporary@123';
const NEW_PASSWORD = 'Changed@12345';

const app = createApp();
const tokens = {};
const users = {};
const userIds = [];
const linkedUserIds = [];
let department;
let designation;
let shift;
let employee;
let otherEmployee;
let managerEmployee;
let clType;
let lwpType;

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
    firstName: 'Leave',
    lastName: 'Worker',
    email: `leave.${suffix}.${RUN}@teamcentro.local`.toLowerCase(),
    departmentId: department.id,
    designationId: designation.id,
    dateOfJoining: '2026-04-01',
    employmentType: 'FULL_TIME',
    ...overrides,
  });
}

async function activateLogin(email) {
  const first = await login(app, email, TEMPORARY_PASSWORD);
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const changed = await request(app)
    .post('/api/v1/auth/change-password')
    .set(authHeader(first.body.data.accessToken))
    .send({ currentPassword: TEMPORARY_PASSWORD, newPassword: NEW_PASSWORD });
  assert.equal(changed.status, 200, JSON.stringify(changed.body));
  const fresh = await login(app, email, NEW_PASSWORD);
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body));
  linkedUserIds.push(fresh.body.data.user.id);
  return fresh.body.data.accessToken;
}

async function allocate(worker, leaveTypeId, allocated, year = 2026) {
  const response = await send('put', '/balances').send({
    employeeId: worker.id,
    leaveTypeId,
    year,
    allocated,
  });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data;
}

async function balancesOf(worker, year = 2026) {
  const response = await send('get', '/balances').query({ employeeId: worker.id, year });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data.balances;
}

function balanceOf(rows, code) {
  return rows.find((row) => row.leaveType.code === code);
}

async function dayOf(worker, date) {
  const response = await api('get', '/attendance').query({ employeeId: worker.id, from: date, to: date });
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data[0];
}

const dayShift = {
  startTime: '09:30',
  endTime: '18:30',
  breakMinutes: 60,
  weeklyOffDays: [0],
};

describe('Leave day rules', () => {
  const assignments = [
    {
      effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
      effectiveTo: null,
      shift: dayShift,
    },
  ];

  it('skips weekly offs and counts half days', () => {
    const week = countLeaveDays({
      from: '2026-04-03',
      to: '2026-04-06',
      dayPart: 'FULL',
      assignments,
    });
    assert.equal(week.status, 'ok');
    assert.equal(week.days, 3);

    const half = countLeaveDays({
      from: '2026-04-02',
      to: '2026-04-02',
      dayPart: 'FIRST_HALF',
      assignments,
    });
    assert.equal(half.days, 0.5);

    const short = countLeaveDays({
      from: '2026-04-02',
      to: '2026-04-02',
      dayPart: 'SHORT',
      assignments,
    });
    assert.equal(short.days, 0.25);

    const hourly = countLeaveDays({
      from: '2026-04-02',
      to: '2026-04-02',
      dayPart: 'HOURLY',
      hours: 2,
      assignments,
    });
    assert.equal(hourly.days, 0.25);
  });

  it('rejects a missing shift, an empty working range, and a multi-day half', () => {
    assert.equal(countLeaveDays({ from: '2026-03-31', to: '2026-03-31', dayPart: 'FULL', assignments }).status, 'no_shift');
    assert.equal(countLeaveDays({ from: '2026-04-05', to: '2026-04-05', dayPart: 'FULL', assignments }).status, 'no_working_day');
    assert.equal(
      countLeaveDays({ from: '2026-04-02', to: '2026-04-03', dayPart: 'FIRST_HALF', assignments }).status,
      'invalid_half_day'
    );
  });

  it('lets opposite half days share a date and blocks a full day', () => {
    assert.equal(
      halfDaysConflict(
        { fromDate: '2026-04-02', toDate: '2026-04-02', dayPart: 'FIRST_HALF' },
        { fromDate: '2026-04-02', toDate: '2026-04-02', dayPart: 'SECOND_HALF' }
      ),
      false
    );
    assert.equal(
      halfDaysConflict(
        { fromDate: '2026-04-02', toDate: '2026-04-02', dayPart: 'FULL' },
        { fromDate: '2026-04-02', toDate: '2026-04-02', dayPart: 'FIRST_HALF' }
      ),
      true
    );
    assert.equal(
      halfDaysConflict(
        { fromDate: '2026-04-02', toDate: '2026-04-02', dayPart: 'SHORT' },
        { fromDate: '2026-04-02', toDate: '2026-04-02', dayPart: 'FIRST_HALF' }
      ),
      true
    );
  });
});

describe('Leaves API', () => {
  before(async () => {
    await connectDatabase();
    tokens.ADMIN = (await loginAsAdmin(app)).accessToken;
    for (const role of ['HR', 'MANAGER', 'EMPLOYEE']) {
      const session = await loginAsRole(app, role);
      tokens[role] = session.accessToken;
      users[role] = session.user;
      userIds.push(session.user.id);
    }

    department = await create('/organization/departments', { name: `Leave Dept ${RUN}`, code: `${RUN}_DEPT` });
    designation = await create('/organization/designations', { name: `Leave Role ${RUN}`, code: `${RUN}_DES` });
    shift = await create('/shifts', {
      name: `Leave Shift ${RUN}`,
      code: `${RUN}_DAY`,
      startTime: '09:30',
      endTime: '18:30',
      graceMinutes: 10,
      breakMinutes: 60,
      weeklyOffDays: [0],
    });

    const types = await send('get', '/types').query({ pageSize: 100, isActive: true });
    assert.equal(types.status, 200, JSON.stringify(types.body));
    clType = types.body.data.find((row) => row.code === 'CL');
    lwpType = types.body.data.find((row) => row.code === 'LWP');
    assert.ok(clType && lwpType);

    managerEmployee = await createEmployee('MGR');
    await getRequiredPrisma().employee.update({
      where: { id: managerEmployee.id },
      data: { userId: users.MANAGER.id },
    });

    employee = await createEmployee(1, {
      reportingManagerId: managerEmployee.id,
      login: { password: TEMPORARY_PASSWORD },
    });
    otherEmployee = await createEmployee(2, { reportingManagerId: managerEmployee.id });
    tokens.EMPLOYEE_LINKED = await activateLogin(employee.email);

    await create('/shifts/assignments', { employeeId: employee.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
    await create('/shifts/assignments', { employeeId: otherEmployee.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
    await create('/shifts/assignments', { employeeId: managerEmployee.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
    await allocate(employee, clType.id, 12);
    await allocate(otherEmployee, clType.id, 4);
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    const own = { employee: { employeeCode: { startsWith: RUN } } };
    await prisma.punchCorrection.deleteMany({ where: own });
    await prisma.attendanceDay.deleteMany({ where: own });
    await prisma.leaveRequest.deleteMany({ where: own });
    await prisma.leaveBalance.deleteMany({ where: own });
    await prisma.punch.deleteMany({ where: own });
    await prisma.employeeShiftAssignment.deleteMany({ where: own });
    const employees = await prisma.employee.findMany({
      where: { employeeCode: { startsWith: RUN } },
      select: { userId: true },
    });
    const leftoverUserIds = employees.map(({ userId }) => userId).filter(Boolean);
    await prisma.employee.deleteMany({ where: { employeeCode: { startsWith: RUN } } });
    await prisma.shift.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.department.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.designation.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.leaveType.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.user.deleteMany({
      where: { id: { in: [...userIds, ...linkedUserIds, ...leftoverUserIds] } },
    });
    await disconnectDatabase();
  });

  it('exposes a public status route and rejects unauthenticated access', async () => {
    const status = await request(app).get(`${BASE}/status`);
    assert.equal(status.status, 200);
    assert.equal((await request(app).get(BASE)).status, 401);
    assert.equal((await request(app).post(`${BASE}/me`).send({})).status, 401);
  });

  it('lets every login read leave types and blocks writes for manager and employee', async () => {
    assert.equal((await send('get', '/types', 'EMPLOYEE_LINKED')).status, 200);
    assert.equal((await send('get', '/types', 'MANAGER')).status, 200);
    assert.equal((await send('post', '/types', 'MANAGER').send({ name: 'Nope', code: `${RUN}_NOPE` })).status, 403);
    assert.equal((await send('post', '/', 'EMPLOYEE_LINKED').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      from: '2026-04-02',
      to: '2026-04-02',
      reason: 'Family function',
    })).status, 403);
  });

  it('creates, updates, and deactivates a custom leave type', async () => {
    const created = await send('post', '/types').send({
      name: `  Comp Off ${RUN}  `,
      code: `${RUN}_co`.toLowerCase(),
      description: 'Compensatory off',
      isPaid: true,
      allowHalfDay: false,
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.data.name, `Comp Off ${RUN}`);
    assert.equal(created.body.data.code, `${RUN}_CO`);
    assert.equal(created.body.data.allowHalfDay, false);

    const duplicate = await send('post', '/types').send({ name: `Comp Off ${RUN}`, code: `${RUN}_OTHER` });
    assert.equal(duplicate.status, 409);

    const patched = await send('patch', `/types/${created.body.data.id}`).send({ description: 'Updated' });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.data.description, 'Updated');

    const deactivated = await send('delete', `/types/${created.body.data.id}`);
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.body.data.isActive, false);
    assert.equal((await send('delete', `/types/${created.body.data.id}`)).status, 409);
    assert.equal((await send('get', `/types/${UNKNOWN_ID}`)).status, 404);
    assert.equal((await send('get', '/types/not-a-uuid')).status, 422);
  });

  it('saves a paid balance and rejects unpaid or reduced allocations', async () => {
    const saved = await allocate(employee, clType.id, 12);
    assert.equal(saved.allocated, 12);
    assert.equal(saved.used, 0);
    assert.equal(saved.pending, 0);
    assert.equal(saved.available, 12);

    const unpaid = await send('put', '/balances').send({
      employeeId: employee.id,
      leaveTypeId: lwpType.id,
      year: 2026,
      allocated: 5,
    });
    assert.equal(unpaid.status, 409);
    assert.equal((await send('get', '/balances', 'MANAGER').query({ employeeId: employee.id, year: 2026 })).status, 200);
    assert.equal((await send('put', '/balances', 'MANAGER').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      year: 2026,
      allocated: 12,
    })).status, 403);
    assert.equal((await send('put', '/balances').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      year: 2026,
      allocated: 1.1,
    })).status, 422);
  });

  it('holds balance on request and does not change attendance until approval', async () => {
    await api('post', '/attendance/calculate').send({ from: '2026-04-02', to: '2026-04-02', employeeId: employee.id });
    assert.equal((await dayOf(employee, '2026-04-02')).status, 'ABSENT');

    const created = await send('post', '/me', 'EMPLOYEE_LINKED').send({
      leaveTypeId: clType.id,
      from: '2026-04-02',
      to: '2026-04-02',
      reason: 'Family function',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.data.status, 'PENDING');
    assert.equal(created.body.data.days, 1);
    assert.equal(created.body.data.employee.id, employee.id);

    const held = balanceOf(await balancesOf(employee), 'CL');
    assert.equal(held.pending, 1);
    assert.equal(held.used, 0);
    assert.equal(held.available, 11);
    assert.equal((await dayOf(employee, '2026-04-02')).status, 'ABSENT');

    const overlap = await send('post', '/me', 'EMPLOYEE_LINKED').send({
      leaveTypeId: clType.id,
      from: '2026-04-02',
      to: '2026-04-03',
      reason: 'Need more days',
    });
    assert.equal(overlap.status, 409);

    const ownCancel = await send('post', `/me/${created.body.data.id}/cancel`, 'EMPLOYEE_LINKED');
    assert.equal(ownCancel.status, 200, JSON.stringify(ownCancel.body));
    assert.equal(ownCancel.body.data.status, 'CANCELLED');
    const released = balanceOf(await balancesOf(employee), 'CL');
    assert.equal(released.pending, 0);
    assert.equal(released.available, 12);
  });

  it('approves leave, updates attendance, and restores both on cancel', async () => {
    const created = await send('post', '/').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      from: '2026-04-03',
      to: '2026-04-06',
      reason: 'Village visit home',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.data.days, 3);

    assert.equal((await send('post', `/${created.body.data.id}/approve`, 'EMPLOYEE_LINKED')).status, 403);

    const managerOther = await send('post', `/${created.body.data.id}/approve`, 'MANAGER').send({ note: 'Team covered' });
    assert.equal(managerOther.status, 200, JSON.stringify(managerOther.body));
    assert.equal(managerOther.body.data.status, 'APPROVED');
    assert.equal(managerOther.body.data.days, 3);

    const used = balanceOf(await balancesOf(employee), 'CL');
    assert.equal(used.pending, 0);
    assert.equal(used.used, 3);
    assert.equal(used.available, 9);

    await api('post', '/attendance/calculate').send({ from: '2026-04-03', to: '2026-04-06', employeeId: employee.id });
    assert.equal((await dayOf(employee, '2026-04-03')).status, 'LEAVE');
    assert.equal((await dayOf(employee, '2026-04-03')).leaveDayPart, 'FULL');
    assert.equal((await dayOf(employee, '2026-04-05')).status, 'WEEKLY_OFF');
    assert.equal((await dayOf(employee, '2026-04-06')).status, 'LEAVE');

    const summary = await api('get', '/attendance/summary').query({
      employeeId: employee.id,
      from: '2026-04-03',
      to: '2026-04-06',
    });
    assert.equal(summary.status, 200, JSON.stringify(summary.body));
    assert.equal(summary.body.data[0].leaveDays, 3);
    assert.equal(summary.body.data[0].counts.LEAVE, 3);

    assert.equal((await send('post', `/${created.body.data.id}/cancel`, 'MANAGER')).status, 403);
    const cancelled = await send('post', `/${created.body.data.id}/cancel`);
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.body));
    const restored = balanceOf(await balancesOf(employee), 'CL');
    assert.equal(restored.used, 0);
    assert.equal(restored.available, 12);
    assert.equal((await dayOf(employee, '2026-04-03')).status, 'ABSENT');
    assert.equal((await dayOf(employee, '2026-04-03')).leaveRequestId, null);
  });

  it('rejects a request with a note and releases the held balance', async () => {
    const created = await send('post', '/me', 'EMPLOYEE_LINKED').send({
      leaveTypeId: clType.id,
      from: '2026-04-07',
      to: '2026-04-07',
      reason: 'Doctor visit planned',
    });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal((await send('post', `/${created.body.data.id}/reject`).send({})).status, 422);

    const rejected = await send('post', `/${created.body.data.id}/reject`).send({ note: 'Need coverage that day' });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.body));
    assert.equal(rejected.body.data.status, 'REJECTED');
    assert.equal(balanceOf(await balancesOf(employee), 'CL').pending, 0);
    assert.equal((await send('post', `/${created.body.data.id}/approve`).send({ note: 'Too late now' })).status, 409);
  });

  it('allows opposite half days and marks half-day leave without punches', async () => {
    const first = await send('post', '/me', 'EMPLOYEE_LINKED').send({
      leaveTypeId: clType.id,
      from: '2026-04-08',
      to: '2026-04-08',
      dayPart: 'FIRST_HALF',
      reason: 'Morning appointment',
    });
    assert.equal(first.status, 201, JSON.stringify(first.body));
    assert.equal(first.body.data.days, 0.5);

    const second = await send('post', '/').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      from: '2026-04-08',
      to: '2026-04-08',
      dayPart: 'SECOND_HALF',
      reason: 'Afternoon appointment',
    });
    assert.equal(second.status, 201, JSON.stringify(second.body));
    assert.equal((await send('post', `/${first.body.data.id}/approve`).send({})).status, 200);

    await api('post', '/attendance/calculate').send({ from: '2026-04-08', to: '2026-04-08', employeeId: employee.id });
    const day = await dayOf(employee, '2026-04-08');
    assert.equal(day.status, 'HALF_DAY');
    assert.equal(day.leaveDayPart, 'FIRST_HALF');

    await send('post', `/${second.body.data.id}/cancel`);
    await send('post', `/${first.body.data.id}/cancel`);
  });

  it('blocks insufficient balance, unpaid types skip balance, and own request cannot be decided', async () => {
    const tooMuch = await send('post', '/').send({
      employeeId: otherEmployee.id,
      leaveTypeId: clType.id,
      from: '2026-04-08',
      to: '2026-04-13',
      reason: 'Need a longer break',
    });
    assert.equal(tooMuch.status, 409);

    const unpaid = await send('post', '/').send({
      employeeId: otherEmployee.id,
      leaveTypeId: lwpType.id,
      from: '2026-04-09',
      to: '2026-04-09',
      reason: 'Personal unpaid day',
    });
    assert.equal(unpaid.status, 201, JSON.stringify(unpaid.body));
    assert.equal((await send('post', `/${unpaid.body.data.id}/approve`).send({})).status, 200);
    await api('post', '/attendance/calculate').send({ from: '2026-04-09', to: '2026-04-09', employeeId: otherEmployee.id });
    assert.equal((await dayOf(otherEmployee, '2026-04-09')).status, 'LEAVE');

    const own = await send('post', '/').send({
      employeeId: managerEmployee.id,
      leaveTypeId: lwpType.id,
      from: '2026-04-10',
      to: '2026-04-10',
      reason: 'Manager personal day',
    });
    assert.equal(own.status, 201, JSON.stringify(own.body));
    assert.equal((await send('post', `/${own.body.data.id}/approve`, 'MANAGER').send({ note: 'Approving myself' })).status, 403);
    assert.equal((await send('post', `/${own.body.data.id}/approve`).send({})).status, 200);
  });

  it('rejects leave before joining, without a shift, on weekly off, and across years', async () => {
    const beforeJoin = await send('post', '/').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      from: '2026-03-31',
      to: '2026-03-31',
      reason: 'Before joining date',
    });
    assert.equal(beforeJoin.status, 409);

    const weeklyOff = await send('post', '/').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      from: '2026-04-05',
      to: '2026-04-05',
      reason: 'Sunday is already off',
    });
    assert.equal(weeklyOff.status, 409);

    const crossYear = await send('post', '/').send({
      employeeId: employee.id,
      leaveTypeId: clType.id,
      from: '2026-12-31',
      to: '2027-01-01',
      reason: 'Year end trip plan',
    });
    assert.equal(crossYear.status, 409);

    const noShiftWorker = await createEmployee(3);
    await allocate(noShiftWorker, clType.id, 2);
    const noShift = await send('post', '/').send({
      employeeId: noShiftWorker.id,
      leaveTypeId: clType.id,
      from: '2026-04-02',
      to: '2026-04-02',
      reason: 'No shift assigned',
    });
    assert.equal(noShift.status, 409);

    assert.equal((await send('post', '/me', 'EMPLOYEE_LINKED').send({
      leaveTypeId: clType.id,
      from: '2026-04-11',
      to: '2026-04-11',
      reason: 'Hi',
    })).status, 422);
    assert.equal((await send('get', `/me/${UNKNOWN_ID}`, 'EMPLOYEE_LINKED')).status, 404);
  });

  it('shows employees only their own requests and balances', async () => {
    const mine = await send('get', '/me', 'EMPLOYEE_LINKED').query({ from: '2026-04-01', to: '2026-04-30' });
    assert.equal(mine.status, 200, JSON.stringify(mine.body));
    assert.ok(mine.body.data.every((row) => row.employee.id === employee.id));

    const balances = await send('get', '/me/balances', 'EMPLOYEE_LINKED').query({ year: 2026 });
    assert.equal(balances.status, 200);
    assert.equal(balances.body.data.employee.id, employee.id);

    const listed = await send('get', '').query({ employeeId: employee.id, status: 'APPROVED' });
    assert.equal(listed.status, 200);
    const other = listed.body.data[0];
    if (other) {
      assert.equal((await send('get', `/me/${other.id}`, 'EMPLOYEE_LINKED')).status, other.employee.id === employee.id ? 200 : 404);
    }

    const otherRequest = await send('get', '').query({ employeeId: otherEmployee.id });
    assert.equal(otherRequest.status, 200);
    if (otherRequest.body.data[0]) {
      assert.equal((await send('get', `/me/${otherRequest.body.data[0].id}`, 'EMPLOYEE_LINKED')).status, 404);
    }

    const unlinked = await send('get', '/me', 'EMPLOYEE').query({ year: 2026 });
    assert.equal(unlinked.status, 404);
  });
});
