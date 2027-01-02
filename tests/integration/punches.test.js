const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, authHeader } = require('../helpers/auth');
const { resolveShiftDate } = require('../../src/modules/punches/utils/punch-time');

const BASE = '/api/v1/punches';
const RUN = `P${Date.now()}`;

const app = createApp();
const tokens = {};
const userIds = [];
let department;
let designation;
let employee;
let shift;

function send(method, path, role = 'ADMIN') {
  return request(app)[method](`${BASE}${path}`).set(authHeader(tokens[role]));
}

function punchBody(overrides = {}) {
  return {
    employeeCode: employee.employeeCode,
    punchedAt: '2026-04-02T09:32:00+05:30',
    method: 'FINGERPRINT',
    source: 'SIMULATOR',
    ...overrides,
  };
}

describe('Punches API', () => {
  before(async () => {
    await connectDatabase();
    tokens.ADMIN = (await loginAsAdmin(app)).accessToken;

    for (const role of ['HR', 'MANAGER', 'EMPLOYEE']) {
      const session = await loginAsRole(app, role);
      tokens[role] = session.accessToken;
      userIds.push(session.user.id);
    }

    department = (
      await request(app)
        .post('/api/v1/organization/departments')
        .set(authHeader(tokens.ADMIN))
        .send({ name: `Punch Dept ${RUN}`, code: `${RUN}_DEPT` })
    ).body.data;
    designation = (
      await request(app)
        .post('/api/v1/organization/designations')
        .set(authHeader(tokens.ADMIN))
        .send({ name: `Punch Role ${RUN}`, code: `${RUN}_DES` })
    ).body.data;
    employee = (
      await request(app)
        .post('/api/v1/employees')
        .set(authHeader(tokens.ADMIN))
        .send({
          employeeCode: `${RUN}-1`,
          firstName: 'Punch',
          lastName: 'Worker',
          email: `punch.${RUN}@teamcentro.local`.toLowerCase(),
          departmentId: department.id,
          designationId: designation.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        })
    ).body.data;
    shift = (
      await request(app)
        .post('/api/v1/shifts')
        .set(authHeader(tokens.ADMIN))
        .send({
          name: `Punch Shift ${RUN}`,
          code: `${RUN}_DAY`,
          startTime: '09:30',
          endTime: '18:30',
          graceMinutes: 10,
          breakMinutes: 60,
          weeklyOffDays: [0],
        })
    ).body.data;
    await request(app)
      .post('/api/v1/shifts/assignments')
      .set(authHeader(tokens.ADMIN))
      .send({ employeeId: employee.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    await prisma.punchCorrection.deleteMany({ where: { employee: { employeeCode: { startsWith: RUN } } } });
    await prisma.attendanceDay.deleteMany({ where: { employee: { employeeCode: { startsWith: RUN } } } });
    await prisma.punch.deleteMany({ where: { employeeCode: { startsWith: RUN } } });
    await prisma.employeeShiftAssignment.deleteMany({
      where: { employee: { employeeCode: { startsWith: RUN } } },
    });
    await prisma.employee.deleteMany({ where: { employeeCode: { startsWith: RUN } } });
    await prisma.shift.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.department.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.designation.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await disconnectDatabase();
  });

  it('rejects unauthenticated access', async () => {
    assert.equal((await request(app).get(BASE)).status, 401);
    assert.equal((await request(app).post(BASE).send(punchBody())).status, 401);
  });

  it('records an immutable simulator punch', async () => {
    const created = await send('post', '').send(punchBody({ rawEventId: `${RUN}-evt-1` }));
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.equal(created.body.data.employeeCode, employee.employeeCode);
    assert.equal(created.body.data.source, 'SIMULATOR');
    assert.equal(created.body.data.officeDate, '2026-04-02');
    assert.equal(created.body.data.shiftDate, '2026-04-02');
    assert.equal(created.body.data.shift.id, shift.id);

    const fetched = await send('get', `/${created.body.data.id}`);
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.data.id, created.body.data.id);

    const listed = await send('get', '').query({ employeeCode: employee.employeeCode, from: '2026-04-02', to: '2026-04-02' });
    assert.equal(listed.status, 200);
    assert.equal(listed.body.data.length, 1);

    assert.equal((await send('patch', `/${created.body.data.id}`).send({ method: 'FACE' })).status, 404);
    assert.equal((await send('delete', `/${created.body.data.id}`)).status, 404);
  });

  it('rejects duplicate punches and duplicate machine events', async () => {
    const duplicate = await send('post', '').send(punchBody());
    assert.equal(duplicate.status, 409);

    const sameEvent = await send('post', '').send(
      punchBody({ punchedAt: '2026-04-02T18:05:00+05:30', rawEventId: `${RUN}-evt-1` })
    );
    assert.equal(sameEvent.status, 409);
  });

  it('rejects punches without timezone, in the future, before joining, or without a shift', async () => {
    const noZone = await send('post', '').send(punchBody({ punchedAt: '2026-04-03T09:32:00' }));
    assert.equal(noZone.status, 422);

    const future = await send('post', '').send(punchBody({ punchedAt: new Date(Date.now() + 2 * 86400000).toISOString() }));
    assert.equal(future.status, 409);

    const early = await send('post', '').send(punchBody({ punchedAt: '2026-03-31T09:32:00+05:30' }));
    assert.equal(early.status, 409);

    const terminal = await send('post', '').send(punchBody({ source: 'TERMINAL', punchedAt: '2026-04-03T09:40:00+05:30' }));
    assert.equal(terminal.status, 422);

    const bare = (
      await request(app)
        .post('/api/v1/employees')
        .set(authHeader(tokens.ADMIN))
        .send({
          employeeCode: `${RUN}-2`,
          firstName: 'No',
          lastName: 'Shift',
          email: `punch2.${RUN}@teamcentro.local`.toLowerCase(),
          departmentId: department.id,
          designationId: designation.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        })
    ).body.data;
    const noShift = await send('post', '').send(punchBody({ employeeCode: bare.employeeCode }));
    assert.equal(noShift.status, 409);
  });

  it('keeps a night-shift checkout on the previous shift date', async () => {
    const nightWorker = (
      await request(app)
        .post('/api/v1/employees')
        .set(authHeader(tokens.ADMIN))
        .send({
          employeeCode: `${RUN}-3`,
          firstName: 'Night',
          lastName: 'Worker',
          email: `punch3.${RUN}@teamcentro.local`.toLowerCase(),
          departmentId: department.id,
          designationId: designation.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        })
    ).body.data;
    const night = (
      await request(app)
        .post('/api/v1/shifts')
        .set(authHeader(tokens.ADMIN))
        .send({
          name: `Night Shift ${RUN}`,
          code: `${RUN}_NIGHT`,
          startTime: '22:00',
          endTime: '06:00',
          breakMinutes: 30,
          weeklyOffDays: [0],
        })
    ).body.data;
    await request(app)
      .post('/api/v1/shifts/assignments')
      .set(authHeader(tokens.ADMIN))
      .send({ employeeId: nightWorker.id, shiftId: night.id, effectiveFrom: '2026-04-01' });

    const prisma = getRequiredPrisma();
    await prisma.employeeShiftAssignment.updateMany({
      where: { employeeId: nightWorker.id },
      data: { effectiveTo: new Date('2026-04-01T00:00:00.000Z') },
    });

    const checkout = await send('post', '').send(
      punchBody({
        employeeCode: nightWorker.employeeCode,
        punchedAt: '2026-04-02T01:15:00+05:30',
      })
    );
    assert.equal(checkout.status, 201, JSON.stringify(checkout.body));
    assert.equal(checkout.body.data.officeDate, '2026-04-02');
    assert.equal(checkout.body.data.shiftDate, '2026-04-01');
    assert.equal(checkout.body.data.shift.id, night.id);

    const afterShift = await send('post', '').send(
      punchBody({
        employeeCode: nightWorker.employeeCode,
        punchedAt: '2026-04-02T09:00:00+05:30',
      })
    );
    assert.equal(afterShift.status, 409);
  });

  it('resolves morning punches against yesterday night shift when today also has a shift', async () => {
    const resolved = resolveShiftDate({
      officeDate: '2026-04-02',
      officeTime: '01:15',
      todayAssignment: { shift: { startTime: '09:30', endTime: '18:30', crossesMidnight: false } },
      yesterdayAssignment: { shift: { startTime: '22:00', endTime: '06:00', crossesMidnight: true } },
    });
    assert.equal(resolved.shiftDate, '2026-04-01');
  });

  it('records a manual HR punch and rejects punches for inactive employees', async () => {
    const manual = await send('post', '').send(
      punchBody({
        punchedAt: '2026-04-02T18:10:00+05:30',
        method: 'MANUAL',
        source: 'MANUAL',
      })
    );
    assert.equal(manual.status, 201, JSON.stringify(manual.body));

    const other = (
      await request(app)
        .post('/api/v1/employees')
        .set(authHeader(tokens.ADMIN))
        .send({
          employeeCode: `${RUN}-4`,
          firstName: 'Inactive',
          lastName: 'Worker',
          email: `punch4.${RUN}@teamcentro.local`.toLowerCase(),
          departmentId: department.id,
          designationId: designation.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        })
    ).body.data;
    await request(app)
      .post('/api/v1/shifts/assignments')
      .set(authHeader(tokens.ADMIN))
      .send({ employeeId: other.id, shiftId: shift.id, effectiveFrom: '2026-04-01' });
    await request(app).delete(`/api/v1/employees/${other.id}`).set(authHeader(tokens.ADMIN));

    const inactive = await send('post', '').send(
      punchBody({ employeeCode: other.employeeCode, punchedAt: '2026-04-02T10:00:00+05:30' })
    );
    assert.equal(inactive.status, 409);
  });

  for (const [role, { read, write }] of Object.entries({
    HR: { read: 200, write: true },
    MANAGER: { read: 200, write: false },
    EMPLOYEE: { read: 403, write: false },
  })) {
    it(`gives ${role} only its own permissions`, async () => {
      assert.equal((await send('get', '', role)).status, read);
      const created = await send('post', '', role).send(
        punchBody({ punchedAt: `2026-04-06T1${role.length}:00:00+05:30` })
      );
      assert.equal(created.status, write ? 201 : 403);
    });
  }
});
