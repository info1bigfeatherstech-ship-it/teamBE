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
    await prisma.role.deleteMany({ where: { code: { startsWith: RUN } } });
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

  it('rejects a team lead as the HR reporting manager', async () => {
    const leadRole = await getRequiredPrisma().role.findUnique({ where: { code: 'TEAM_LEAD' } });
    const lead = await createEmployee({
      login: { roleId: leadRole.id, password: TEMPORARY_PASSWORD },
    });
    userIds.push(lead.user.id);

    const report = await send('post', '').send(uniqueEmployee({ reportingManagerId: lead.id }));
    assert.equal(report.status, 409);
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

  function users(method, path = '') {
    return request(app)[method](`/api/v1/users${path}`).set(authHeader(tokens.ADMIN));
  }

  async function createUser(email, overrides = {}) {
    const response = await users('post').send({
      email,
      password: TEMPORARY_PASSWORD,
      firstName: 'Standalone',
      lastName: 'Account',
      roleId: employeeRoleId,
      ...overrides,
    });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    userIds.push(response.body.data.id);
    return response.body.data;
  }

  it('defaults the login role to EMPLOYEE', async () => {
    const together = await createEmployee({ login: { password: TEMPORARY_PASSWORD } });
    assert.equal(together.user.role.code, 'EMPLOYEE');

    const later = await createEmployee();
    const response = await send('post', `/${later.id}/login`, 'HR').send({ password: TEMPORARY_PASSWORD });
    assert.equal(response.status, 201, JSON.stringify(response.body));
    assert.equal(response.body.data.user.role.code, 'EMPLOYEE');

    const other = await createEmployee();
    const unknownRole = await send('post', `/${other.id}/login`).send({
      roleId: UNKNOWN_ID,
      password: TEMPORARY_PASSWORD,
    });
    assert.equal(unknownRole.status, 404);
  });

  it('does not create a standalone user with an employee email', async () => {
    const employee = await createEmployee();
    const blocked = await users('post').send({
      email: employee.email.toUpperCase(),
      password: TEMPORARY_PASSWORD,
      firstName: 'Rahul',
      lastName: 'Sharma',
      roleId: employeeRoleId,
    });
    assert.equal(blocked.status, 409);
    assert.match(blocked.body.message, /\/employees\/.+\/login/);

    const user = await createUser(`free.${RUN}@teamcentro.local`.toLowerCase());
    const moved = await users('patch', `/${user.id}`).send({ email: employee.email });
    assert.equal(moved.status, 409);
  });

  it('lets an admin link an existing user with the same email', async () => {
    const email = `link.${RUN}@teamcentro.local`.toLowerCase();
    const user = await createUser(email);
    assert.equal(user.employee, null);

    const withLogin = await send('post', '').send(
      uniqueEmployee({ email, login: { password: TEMPORARY_PASSWORD } })
    );
    assert.equal(withLogin.status, 409);

    const employee = await createEmployee({ email });
    const conflict = await send('post', `/${employee.id}/login`).send({ password: TEMPORARY_PASSWORD });
    assert.equal(conflict.status, 409);
    assert.match(conflict.body.message, /link/);

    const path = `/${employee.id}/login/link`;
    assert.equal((await send('post', path, 'HR').send({ userId: user.id })).status, 403);
    assert.equal((await send('post', path).send({ userId: 'nope' })).status, 422);
    assert.equal((await send('post', path).send({ userId: UNKNOWN_ID })).status, 404);
    assert.equal((await send('post', `/${UNKNOWN_ID}/login/link`).send({ userId: user.id })).status, 404);

    const stranger = await createUser(`stranger.${RUN}@teamcentro.local`.toLowerCase());
    assert.equal((await send('post', path).send({ userId: stranger.id })).status, 409);

    await users('delete', `/${user.id}`);
    assert.equal((await send('post', path).send({ userId: user.id })).status, 409);
    await users('patch', `/${user.id}`).send({ isActive: true });

    const unlinked = await users('get').query({ search: email, linked: 'false' });
    assert.equal(unlinked.body.data.length, 1);

    const results = await Promise.all([
      send('post', path).send({ userId: user.id }),
      send('post', path).send({ userId: user.id }),
    ]);
    assert.deepEqual(results.map((result) => result.status).sort(), [200, 409]);

    const linked = (await users('get', `/${user.id}`)).body.data;
    assert.equal(linked.employee.id, employee.id);
    assert.equal(linked.firstName, employee.firstName);
    assert.equal(linked.lastName, employee.lastName);
    assert.equal((await users('get').query({ search: email, linked: 'false' })).body.data.length, 0);
    assert.equal((await users('get').query({ search: email, linked: 'true' })).body.data.length, 1);

    const another = await createEmployee();
    assert.equal((await send('post', `/${another.id}/login/link`).send({ userId: user.id })).status, 409);

    const session = await login(app, email, TEMPORARY_PASSWORD);
    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set(authHeader(session.body.data.accessToken))
      .send({ currentPassword: TEMPORARY_PASSWORD, newPassword: 'Changed@12345' });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    const fresh = await login(app, email, 'Changed@12345');
    const own = await request(app).get('/api/v1/attendance/me').set(authHeader(fresh.body.data.accessToken));
    assert.equal(own.status, 200, JSON.stringify(own.body));
  });

  it('keeps linked user identity on the employee record', async () => {
    const employee = await createEmployee({ login: { password: TEMPORARY_PASSWORD } });
    const path = `/${employee.user.id}`;

    assert.equal((await users('patch', path).send({ firstName: 'Changed' })).status, 409);
    assert.equal((await users('patch', path).send({ lastName: 'Changed' })).status, 409);
    assert.equal((await users('patch', path).send({ email: `x.${RUN}@teamcentro.local` })).status, 409);

    const managerRole = await getRequiredPrisma().role.findUnique({ where: { code: 'MANAGER' } });
    const resubmitted = await users('patch', path).send({
      email: employee.email,
      firstName: employee.firstName,
      lastName: employee.lastName,
      roleId: managerRole.id,
    });
    assert.equal(resubmitted.status, 200, JSON.stringify(resubmitted.body));
    assert.equal(resubmitted.body.data.role.code, 'MANAGER');

    await users('delete', path);
    const stillActive = await send('patch', `/${employee.id}`).send({ isActive: true });
    assert.equal(stillActive.body.data.user.isActive, false);
    assert.equal((await users('patch', path).send({ isActive: true })).status, 200);

    await send('delete', `/${employee.id}`);
    assert.equal((await users('patch', path).send({ isActive: true })).status, 409);
    const restored = await send('patch', `/${employee.id}`).send({ isActive: true });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.data.user.isActive, true);
  });

  it('limits which roles HR can assign and see', async () => {
    const prisma = getRequiredPrisma();
    const roleId = async (code) => (await prisma.role.findUnique({ where: { code } })).id;
    const custom = await prisma.role.create({ data: { name: `Custom ${RUN}`, code: `${RUN}_CUSTOM` } });

    const roles = await request(app).get('/api/v1/roles').query({ pageSize: 100 }).set(authHeader(tokens.HR));
    assert.equal(roles.status, 200);
    assert.deepEqual(roles.body.data.map((role) => role.code).sort(), ['EMPLOYEE', 'MANAGER', 'TEAM_LEAD']);
    assert.equal(roles.body.meta.total, 3);

    const adminRoleId = await roleId('ADMIN');
    assert.equal((await request(app).get(`/api/v1/roles/${adminRoleId}`).set(authHeader(tokens.HR))).status, 404);
    assert.equal((await request(app).get(`/api/v1/roles/${employeeRoleId}`).set(authHeader(tokens.HR))).status, 200);
    assert.equal((await request(app).get(`/api/v1/roles/${adminRoleId}`).set(authHeader(tokens.ADMIN))).status, 200);

    const employee = await createEmployee();
    for (const blocked of [adminRoleId, await roleId('HR'), custom.id]) {
      const login = { roleId: blocked, password: TEMPORARY_PASSWORD };
      const payload = uniqueEmployee({ login });
      assert.equal((await send('post', '', 'HR').send(payload)).status, 403);
      assert.equal(await prisma.employee.count({ where: { employeeCode: payload.employeeCode } }), 0);
      assert.equal((await send('post', `/${employee.id}/login`, 'HR').send(login)).status, 403);
    }

    const allowed = await send('post', `/${employee.id}/login`, 'HR').send({
      roleId: await roleId('MANAGER'),
      password: TEMPORARY_PASSWORD,
    });
    assert.equal(allowed.status, 201, JSON.stringify(allowed.body));
    assert.equal(allowed.body.data.user.role.code, 'MANAGER');

    const leadEmployee = await createEmployee();
    const leadLogin = await send('post', `/${leadEmployee.id}/login`, 'HR').send({
      roleId: await roleId('TEAM_LEAD'),
      password: TEMPORARY_PASSWORD,
    });
    assert.equal(leadLogin.status, 201, JSON.stringify(leadLogin.body));
    assert.equal(leadLogin.body.data.user.role.code, 'TEAM_LEAD');

    const byAdmin = await createEmployee({ login: { roleId: custom.id, password: TEMPORARY_PASSWORD } });
    assert.equal(byAdmin.user.role.code, custom.code);
  });

  it('protects privileged employee logins from HR', async () => {
    const prisma = getRequiredPrisma();
    for (const code of ['ADMIN', 'HR']) {
      const role = await prisma.role.findUnique({ where: { code } });
      const employee = await createEmployee({ login: { roleId: role.id, password: TEMPORARY_PASSWORD } });
      const path = `/${employee.id}`;

      const details = await send('patch', path, 'HR').send({ phone: '9876543210', email: employee.email });
      assert.equal(details.status, 200, JSON.stringify(details.body));

      const newEmail = `${code}.${RUN}@teamcentro.local`.toLowerCase();
      assert.equal((await send('patch', path, 'HR').send({ email: newEmail })).status, 403);
      assert.equal((await send('delete', path, 'HR')).status, 403);

      assert.equal((await send('patch', path).send({ email: newEmail })).status, 200);
      assert.equal((await send('delete', path)).status, 200);
      assert.equal((await send('patch', path, 'HR').send({ isActive: true })).status, 403);
      const restored = await send('patch', path).send({ isActive: true });
      assert.equal(restored.status, 200);
      assert.equal(restored.body.data.user.isActive, true);
    }

    const regular = await createEmployee({ login: { password: TEMPORARY_PASSWORD } });
    const moved = await send('patch', `/${regular.id}`, 'HR').send({ email: `moved.${RUN}@teamcentro.local` });
    assert.equal(moved.status, 200);
    assert.equal((await send('delete', `/${regular.id}`, 'HR')).status, 200);
    assert.equal((await send('patch', `/${regular.id}`, 'HR').send({ isActive: true })).status, 200);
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
      // This manager has no linked employee, so nobody is on their team.
      assert.equal((await send('get', `/${employee.id}`, role)).status, role === 'MANAGER' ? 404 : read);
      assert.equal((await send('post', '', role).send(uniqueEmployee())).status, write ? 201 : 403);
      assert.equal(
        (await send('patch', `/${employee.id}`, role).send({ phone: '9876543210' })).status,
        write ? 200 : 403
      );
    });
  }
});
