const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, authHeader } = require('../helpers/auth');
const { todayInCompany, addDays, weekdayOf } = require('../../src/modules/shifts/utils/shift-time');

const BASE = '/api/v1/shifts';
const RUN = `S${Date.now()}`;

const app = createApp();
const tokens = {};
const userIds = [];
let sequence = 0;
let department;
let designation;
let employee;

function send(method, path, role = 'ADMIN') {
  return request(app)[method](`${BASE}${path}`).set(authHeader(tokens[role]));
}

function uniqueShift(overrides = {}) {
  sequence += 1;
  return {
    name: `Shift ${RUN} ${sequence}`,
    code: `${RUN}_${sequence}`,
    startTime: '09:30',
    endTime: '18:30',
    graceMinutes: 10,
    breakMinutes: 60,
    weeklyOffDays: [0],
    ...overrides,
  };
}

async function createShift(overrides) {
  const response = await send('post', '').send(uniqueShift(overrides));
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data;
}

describe('Shifts API', () => {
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
        .send({ name: `Shift Dept ${RUN}`, code: `${RUN}_DEPT` })
    ).body.data;
    designation = (
      await request(app)
        .post('/api/v1/organization/designations')
        .set(authHeader(tokens.ADMIN))
        .send({ name: `Shift Role ${RUN}`, code: `${RUN}_DES` })
    ).body.data;
    employee = (
      await request(app)
        .post('/api/v1/employees')
        .set(authHeader(tokens.ADMIN))
        .send({
          employeeCode: `${RUN}-1`,
          firstName: 'Shift',
          lastName: 'Worker',
          email: `shift.${RUN}@teamcentro.local`.toLowerCase(),
          departmentId: department.id,
          designationId: designation.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        })
    ).body.data;
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    await prisma.attendanceDay.deleteMany({ where: { employee: { employeeCode: { startsWith: RUN } } } });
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
  });

  it('creates a day shift and a night shift', async () => {
    const day = await createShift({ name: `  General   ${RUN} `, code: `${RUN}_day`.toLowerCase() });
    assert.equal(day.name, `General ${RUN}`);
    assert.equal(day.code, `${RUN}_DAY`);
    assert.equal(day.crossesMidnight, false);
    assert.deepEqual(day.weeklyOffNames, ['Sunday']);

    const night = await createShift({
      startTime: '22:00',
      endTime: '06:00',
      breakMinutes: 30,
      weeklyOffDays: [0, 6],
    });
    assert.equal(night.crossesMidnight, true);
    assert.deepEqual(night.weeklyOffDays, [0, 6]);
  });

  it('rejects invalid shift timing', async () => {
    const sameTime = await send('post', '').send(uniqueShift({ startTime: '09:00', endTime: '09:00' }));
    assert.equal(sameTime.status, 422);
    assert.ok(sameTime.body.details.fieldErrors.endTime);

    const longBreak = await send('post', '').send(
      uniqueShift({ startTime: '09:00', endTime: '10:00', breakMinutes: 60 })
    );
    assert.equal(longBreak.status, 422);

    const badOff = await send('post', '').send(uniqueShift({ weeklyOffDays: [0, 0] }));
    assert.equal(badOff.status, 422);
  });

  it('rejects duplicate name and code', async () => {
    const shift = await createShift();
    const sameCode = await send('post', '').send(uniqueShift({ code: shift.code.toLowerCase() }));
    assert.equal(sameCode.status, 409);
    const sameName = await send('post', '').send(uniqueShift({ name: shift.name.toUpperCase() }));
    assert.equal(sameName.status, 409);
  });

  it('assigns a shift and keeps history when the shift changes', async () => {
    const first = await createShift();
    const second = await createShift({ startTime: '10:00', endTime: '19:00' });
    const joining = '2026-04-01';

    const assigned = await send('post', '/assignments').send({
      employeeId: employee.id,
      shiftId: first.id,
      effectiveFrom: joining,
    });
    assert.equal(assigned.status, 201);
    assert.equal(assigned.body.data.effectiveTo, null);
    assert.equal(assigned.body.data.shift.id, first.id);

    const sameAgain = await send('post', '/assignments').send({
      employeeId: employee.id,
      shiftId: first.id,
      effectiveFrom: '2026-05-01',
    });
    assert.equal(sameAgain.status, 409);

    const changed = await send('post', '/assignments').send({
      employeeId: employee.id,
      shiftId: second.id,
      effectiveFrom: '2026-06-01',
    });
    assert.equal(changed.status, 201);

    const history = await send('get', '/assignments').query({ employeeId: employee.id });
    assert.equal(history.status, 200);
    assert.equal(history.body.data.length, 2);
    const closed = history.body.data.find((row) => row.shift.id === first.id);
    assert.equal(closed.effectiveTo, '2026-05-31');

    const onOldDate = await send('get', `/assignments/current/${employee.id}`).query({
      date: '2026-05-15',
    });
    assert.equal(onOldDate.status, 200);
    assert.equal(onOldDate.body.data.assignment.shift.id, first.id);

    const onNewDate = await send('get', `/assignments/current/${employee.id}`).query({
      date: '2026-06-01',
    });
    assert.equal(onNewDate.body.data.assignment.shift.id, second.id);

    const sunday = '2026-06-07';
    assert.equal(weekdayOf(sunday), 0);
    const weeklyOff = await send('get', `/assignments/current/${employee.id}`).query({ date: sunday });
    assert.equal(weeklyOff.body.data.isWeeklyOff, true);

    const employeeView = await request(app)
      .get(`/api/v1/employees/${employee.id}`)
      .set(authHeader(tokens.ADMIN));
    assert.equal(employeeView.body.data.currentShift.id, second.id);
  });

  it('rejects assignment before joining, on inactive records, and before the current start', async () => {
    const other = (
      await request(app)
        .post('/api/v1/employees')
        .set(authHeader(tokens.ADMIN))
        .send({
          employeeCode: `${RUN}-2`,
          firstName: 'Other',
          lastName: 'Worker',
          email: `shift2.${RUN}@teamcentro.local`.toLowerCase(),
          departmentId: department.id,
          designationId: designation.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        })
    ).body.data;
    const shift = await createShift();

    const early = await send('post', '/assignments').send({
      employeeId: other.id,
      shiftId: shift.id,
      effectiveFrom: '2026-03-01',
    });
    assert.equal(early.status, 409);

    await send('post', '/assignments').send({
      employeeId: other.id,
      shiftId: shift.id,
      effectiveFrom: '2026-04-01',
    });
    const earlierChange = await send('post', '/assignments').send({
      employeeId: other.id,
      shiftId: (await createShift()).id,
      effectiveFrom: '2026-04-01',
    });
    assert.equal(earlierChange.status, 409);

    await request(app)
      .delete(`/api/v1/employees/${other.id}`)
      .set(authHeader(tokens.ADMIN));
    const inactiveEmployee = await send('post', '/assignments').send({
      employeeId: other.id,
      shiftId: shift.id,
      effectiveFrom: '2026-07-01',
    });
    assert.equal(inactiveEmployee.status, 409);
  });

  it('locks timing after assignment and blocks deactivation while assigned', async () => {
    const worker = (
      await request(app)
        .post('/api/v1/employees')
        .set(authHeader(tokens.ADMIN))
        .send({
          employeeCode: `${RUN}-3`,
          firstName: 'Lock',
          lastName: 'Worker',
          email: `shift3.${RUN}@teamcentro.local`.toLowerCase(),
          departmentId: department.id,
          designationId: designation.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        })
    ).body.data;
    const shift = await createShift();
    await send('post', '/assignments').send({
      employeeId: worker.id,
      shiftId: shift.id,
      effectiveFrom: '2026-04-01',
    });

    const timing = await send('patch', `/${shift.id}`).send({ startTime: '08:00' });
    assert.equal(timing.status, 409);

    const renamed = await send('patch', `/${shift.id}`).send({ name: `Renamed ${RUN}` });
    assert.equal(renamed.status, 200);

    const blocked = await send('delete', `/${shift.id}`);
    assert.equal(blocked.status, 409);

    await request(app).delete(`/api/v1/employees/${worker.id}`).set(authHeader(tokens.ADMIN));
    const deactivated = await send('delete', `/${shift.id}`);
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.body.data.isActive, false);
  });

  it('returns 404 when the employee does not exist', async () => {
    const missing = await send('get', '/assignments/current/11111111-1111-4111-8111-111111111111');
    assert.equal(missing.status, 404);
    assert.equal(missing.body.message, 'Employee not found');
  });

  it('blocks joining-date edits and reactivation that would break shift history', async () => {
    const worker = (
      await request(app)
        .post('/api/v1/employees')
        .set(authHeader(tokens.ADMIN))
        .send({
          employeeCode: `${RUN}-4`,
          firstName: 'History',
          lastName: 'Worker',
          email: `shift4.${RUN}@teamcentro.local`.toLowerCase(),
          departmentId: department.id,
          designationId: designation.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        })
    ).body.data;
    const shift = await createShift();
    await send('post', '/assignments').send({
      employeeId: worker.id,
      shiftId: shift.id,
      effectiveFrom: '2026-04-01',
    });

    const joining = await request(app)
      .patch(`/api/v1/employees/${worker.id}`)
      .set(authHeader(tokens.ADMIN))
      .send({ dateOfJoining: '2026-04-02' });
    assert.equal(joining.status, 409);

    await request(app).delete(`/api/v1/employees/${worker.id}`).set(authHeader(tokens.ADMIN));
    await send('delete', `/${shift.id}`);
    const reactivate = await request(app)
      .patch(`/api/v1/employees/${worker.id}`)
      .set(authHeader(tokens.ADMIN))
      .send({ isActive: true });
    assert.equal(reactivate.status, 409);
  });

  it('marks today using the office calendar', async () => {
    const today = todayInCompany();
    assert.match(today, /^\d{4}-\d{2}-\d{2}$/);
    assert.equal(addDays('2026-06-01', -1), '2026-05-31');
  });

  for (const [role, { read, write }] of Object.entries({
    HR: { read: 200, write: true },
    MANAGER: { read: 200, write: false },
    EMPLOYEE: { read: 403, write: false },
  })) {
    it(`gives ${role} only its own permissions`, async () => {
      const shift = await createShift();
      assert.equal((await send('get', '', role)).status, read);
      assert.equal((await send('get', `/${shift.id}`, role)).status, read);
      assert.equal((await send('post', '', role).send(uniqueShift())).status, write ? 201 : 403);
    });
  }
});
