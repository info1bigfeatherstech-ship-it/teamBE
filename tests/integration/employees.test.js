const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, login, authHeader } = require('../helpers/auth');

const BASE = '/api/v1/employees';
const UNKNOWN_ID = '11111111-1111-4111-8111-111111111111';
const RUN = `E${Date.now()}`;
const TEMPORARY_PASSWORD = 'Temporary@123';

const app = createApp();
const tokens = {};
const userIds = [];
let sequence = 0;
let department;
let designation;
let employeeRoleId;

function send(method, path, role = 'ADMIN') {
  return request(app)[method](`${BASE}${path}`).set(authHeader(tokens[role]));
}

function uniqueEmployee(overrides = {}) {
  sequence += 1;
  return {
    employeeCode: `${RUN}-${sequence}`,
    firstName: 'Rahul',
    lastName: 'Sharma',
    email: `emp.${RUN}.${sequence}@teamcentro.local`.toLowerCase(),
    departmentId: department.id,
    designationId: designation.id,
    dateOfJoining: '2026-04-01',
    employmentType: 'FULL_TIME',
    ...overrides,
  };
}

async function createEmployee(overrides) {
  const response = await send('post', '').send(uniqueEmployee(overrides));
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data;
}

describe('Employees API', () => {
  before(async () => {
    await connectDatabase();
    tokens.ADMIN = (await loginAsAdmin(app)).accessToken;

    for (const role of ['HR', 'MANAGER', 'EMPLOYEE']) {
      const session = await loginAsRole(app, role);
      tokens[role] = session.accessToken;
      userIds.push(session.user.id);
    }

    const prisma = getRequiredPrisma();
    employeeRoleId = (await prisma.role.findUnique({ where: { code: 'EMPLOYEE' } })).id;
    department = (
      await request(app)
        .post('/api/v1/organization/departments')
        .set(authHeader(tokens.ADMIN))
        .send({ name: `Sales ${RUN}`, code: `${RUN}_SALES` })
    ).body.data;
    designation = (
      await request(app)
        .post('/api/v1/organization/designations')
        .set(authHeader(tokens.ADMIN))
        .send({ name: `Sales Manager ${RUN}`, code: `${RUN}_SM` })
    ).body.data;
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    const employees = await prisma.employee.findMany({
      where: { employeeCode: { startsWith: RUN } },
      select: { userId: true },
    });
    const linkedUserIds = employees.map(({ userId }) => userId).filter(Boolean);
    await prisma.employee.deleteMany({ where: { employeeCode: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { id: { in: [...userIds, ...linkedUserIds] } } });
    await prisma.department.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.designation.deleteMany({ where: { code: { startsWith: RUN } } });
    await disconnectDatabase();
  });

  it('rejects unauthenticated access', async () => {
    assert.equal((await request(app).get(BASE)).status, 401);
    assert.equal((await request(app).post(BASE).send(uniqueEmployee())).status, 401);
  });

  it('creates an employee with department and designation', async () => {
    const payload = uniqueEmployee({
      firstName: '  Rahul  ',
      employeeCode: `${RUN}-norm`.toLowerCase(),
      phone: '+919876543210',
    });
    const response = await send('post', '').send(payload);

    assert.equal(response.status, 201);
    assert.equal(response.body.data.employeeCode, `${RUN}-NORM`);
    assert.equal(response.body.data.firstName, 'Rahul');
    assert.equal(response.body.data.dateOfJoining, '2026-04-01');
    assert.equal(response.body.data.department.id, department.id);
    assert.equal(response.body.data.designation.id, designation.id);
    assert.equal(response.body.data.user, null);
    assert.equal(response.body.data.currentShift, null);
    assert.equal(response.body.data.isActive, true);
  });

  it('creates the login together with the employee', async () => {
    const payload = uniqueEmployee({
      login: { roleId: employeeRoleId, password: TEMPORARY_PASSWORD },
    });
    const response = await send('post', '').send(payload);

    assert.equal(response.status, 201);
    assert.equal(response.body.data.user.email, payload.email);
    assert.equal(response.body.data.user.mustChangePassword, true);
    assert.equal(response.body.data.user.role.code, 'EMPLOYEE');
    assert.equal(JSON.stringify(response.body).includes(TEMPORARY_PASSWORD), false);
    userIds.push(response.body.data.user.id);

    const signedIn = await login(app, payload.email, TEMPORARY_PASSWORD);
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.body.data.user.mustChangePassword, true);
  });

  it('reports invalid fields by name', async () => {
    const invalid = await send('post', '').send(
      uniqueEmployee({
        employeeCode: '?',
        email: 'not-an-email',
        dateOfJoining: '2026-02-31',
        employmentType: 'FULLTIME',
        departmentId: 'abc',
      })
    );

    assert.equal(invalid.status, 422);
    assert.deepEqual(Object.keys(invalid.body.details.fieldErrors).sort(), [
      'dateOfJoining',
      'departmentId',
      'email',
      'employeeCode',
      'employmentType',
    ]);
  });

  it('rejects inactive department, unknown designation, and duplicate code', async () => {
    const inactive = (
      await request(app)
        .post('/api/v1/organization/departments')
        .set(authHeader(tokens.ADMIN))
        .send({ name: `Closed ${RUN}`, code: `${RUN}_CLOSED` })
    ).body.data;
    await request(app)
      .delete(`/api/v1/organization/departments/${inactive.id}`)
      .set(authHeader(tokens.ADMIN));

    const inactiveDepartment = await send('post', '').send(
      uniqueEmployee({ departmentId: inactive.id })
    );
    assert.equal(inactiveDepartment.status, 409);

    const missingDesignation = await send('post', '').send(
      uniqueEmployee({ designationId: UNKNOWN_ID })
    );
    assert.equal(missingDesignation.status, 404);

    const created = await createEmployee();
    const duplicate = await send('post', '').send(
      uniqueEmployee({ employeeCode: created.employeeCode })
    );
    assert.equal(duplicate.status, 409);
  });

  it('rejects a reporting cycle', async () => {
    const manager = await createEmployee();
    const report = await createEmployee({ reportingManagerId: manager.id });

    const cycle = await send('patch', `/${manager.id}`).send({ reportingManagerId: report.id });
    assert.equal(cycle.status, 409);

    const self = await send('patch', `/${manager.id}`).send({ reportingManagerId: manager.id });
    assert.equal(self.status, 409);
  });

  it('lists by department and search', async () => {
    const employee = await createEmployee({ firstName: 'Searchable' });
    const list = await send('get', '').query({
      departmentId: department.id,
      search: employee.employeeCode.toLowerCase(),
    });

    assert.equal(list.status, 200);
    assert.equal(list.body.data[0].id, employee.id);
    assert.equal(list.body.meta.page, 1);
  });

  it('updates employee fields and keeps the linked login in sync', async () => {
    const employee = await createEmployee({
      login: { roleId: employeeRoleId, password: TEMPORARY_PASSWORD },
    });
    userIds.push(employee.user.id);

    const updatedEmail = `updated.${RUN}@teamcentro.local`.toLowerCase();
    const updated = await send('patch', `/${employee.id}`).send({
      firstName: 'Updated',
      email: `updated.${RUN}@teamcentro.local`,
      phone: null,
    });

    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.firstName, 'Updated');
    assert.equal(updated.body.data.email, updatedEmail);
    assert.equal(updated.body.data.user.email, updatedEmail);
    assert.equal(updated.body.data.phone, null);
  });

  it('creates a login later and deactivates employee with the login', async () => {
    const employee = await createEmployee();
    const createdLogin = await send('post', `/${employee.id}/login`).send({
      roleId: employeeRoleId,
      password: TEMPORARY_PASSWORD,
    });

    assert.equal(createdLogin.status, 201);
    assert.equal(createdLogin.body.data.user.email, employee.email);
    userIds.push(createdLogin.body.data.user.id);

    const again = await send('post', `/${employee.id}/login`).send({
      roleId: employeeRoleId,
      password: TEMPORARY_PASSWORD,
    });
    assert.equal(again.status, 409);

    const signedIn = await login(app, employee.email, TEMPORARY_PASSWORD);
    assert.equal(signedIn.status, 200);

    const deactivated = await send('delete', `/${employee.id}`);
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.body.data.isActive, false);
    assert.equal(deactivated.body.data.user.isActive, false);
    assert.equal((await login(app, employee.email, TEMPORARY_PASSWORD)).status, 403);
    assert.equal((await send('delete', `/${employee.id}`)).status, 409);
    assert.equal((await send('get', `/${employee.id}`)).status, 200);
  });

  it('blocks deactivating a department or designation that still has active employees', async () => {
    await createEmployee();

    const departmentDelete = await request(app)
      .delete(`/api/v1/organization/departments/${department.id}`)
      .set(authHeader(tokens.ADMIN));
    assert.equal(departmentDelete.status, 409);

    const designationDelete = await request(app)
      .delete(`/api/v1/organization/designations/${designation.id}`)
      .set(authHeader(tokens.ADMIN));
    assert.equal(designationDelete.status, 409);
  });

  it('handles unknown and invalid ids', async () => {
    assert.equal((await send('get', `/${UNKNOWN_ID}`)).status, 404);
    assert.equal((await send('get', '/not-a-uuid')).status, 422);
  });

  for (const [role, { read, write }] of Object.entries({
    HR: { read: 200, write: true },
    MANAGER: { read: 200, write: false },
    EMPLOYEE: { read: 403, write: false },
  })) {
    it(`gives ${role} only its own permissions`, async () => {
      const employee = await createEmployee();

      assert.equal((await send('get', '', role)).status, read);
      assert.equal((await send('get', `/${employee.id}`, role)).status, read);
      assert.equal((await send('post', '', role).send(uniqueEmployee())).status, write ? 201 : 403);
      assert.equal(
        (await send('patch', `/${employee.id}`, role).send({ phone: '9876543210' })).status,
        write ? 200 : 403
      );
    });
  }
});
