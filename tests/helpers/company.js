const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const { getRequiredPrisma } = require('../../src/config/database');
const { hashPassword } = require('../../src/common/security/password');
const { loginAsPlatformAdmin, login, authHeader } = require('./auth');

const PASSWORD = 'Fixture@12345';
const JOINING = '2026-03-01';

/** Builds an isolated company so tests can change company-wide data safely. */
async function createCompanyFixture(app) {
  const prisma = getRequiredPrisma();
  const platform = await loginAsPlatformAdmin(app);
  const code = `F${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
  const adminEmail = `admin.${code.toLowerCase()}@example.local`;
  const created = await request(app)
    .post('/api/v1/companies')
    .set(authHeader(platform.accessToken))
    .send({
      name: `Fixture ${code}`,
      code,
      timezone: 'Asia/Kolkata',
      admin: { email: adminEmail, firstName: 'Fixture', lastName: 'Admin', password: PASSWORD },
    });
  assert.equal(created.status, 201, JSON.stringify(created.body));
  const companyId = created.body.data.company.id;
  await prisma.user.updateMany({
    where: { companyId },
    data: { mustChangePassword: false, temporaryPasswordExpiresAt: null },
  });
  const passwordHash = await hashPassword(PASSWORD);

  async function signIn(email) {
    const response = await login(app, email, PASSWORD, code);
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return response.body.data.accessToken;
  }

  const admin = await signIn(adminEmail);
  const api = (method, path, token = admin) => request(app)[method](`/api/v1${path}`).set(authHeader(token));

  async function ok(method, path, body, status = method === 'post' ? 201 : 200) {
    const call = api(method, path);
    const response = await (body === undefined ? call : call.send(body));
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(response.body)}`);
    return response.body.data;
  }

  async function user(roleCode) {
    const role = await prisma.role.findUnique({ where: { code: roleCode } });
    const record = await prisma.user.create({
      data: {
        companyId,
        email: `${roleCode.toLowerCase()}.${crypto.randomUUID()}@example.local`,
        passwordHash,
        firstName: 'Fixture',
        lastName: roleCode,
        roleId: role.id,
      },
    });
    return { id: record.id, token: await signIn(record.email) };
  }

  const department = await ok('post', '/organization/departments', { name: 'Fixture Dept', code: 'FIX_DEPT' });
  const designation = await ok('post', '/organization/designations', { name: 'Fixture Role', code: 'FIX_ROLE' });
  const shift = await ok('post', '/shifts', {
    name: 'Fixture Day',
    code: 'FIX_DAY',
    startTime: '09:30',
    endTime: '18:30',
    graceMinutes: 10,
    breakMinutes: 60,
    weeklyOffDays: [0],
  });
  const types = await ok('get', '/leaves/types?pageSize=100');
  const paid = types.find((type) => type.code === 'CL');
  const unpaid = types.find((type) => !type.isPaid);

  let count = 0;
  async function employee({ managerId, login: account, balance } = {}) {
    count += 1;
    const record = await ok('post', '/employees', {
      employeeCode: `FIX-${count}`,
      firstName: 'Fixture',
      lastName: 'Worker',
      email: `worker${count}@example.local`,
      departmentId: department.id,
      designationId: designation.id,
      dateOfJoining: JOINING,
      employmentType: 'FULL_TIME',
      ...(managerId ? { reportingManagerId: managerId } : {}),
    });
    if (account) {
      await prisma.employee.update({ where: { id: record.id }, data: { userId: account.id } });
    }
    await ok('post', '/shifts/assignments', { employeeId: record.id, shiftId: shift.id, effectiveFrom: JOINING });
    if (balance !== undefined) {
      await allocate(record, balance);
    }
    return record;
  }

  function allocate(worker, allocated) {
    return ok('put', '/leaves/balances', { employeeId: worker.id, leaveTypeId: paid.id, year: 2026, allocated });
  }

  async function balance(worker) {
    return (await ok('get', `/leaves/balances?employeeId=${worker.id}&year=2026`)).balances[0];
  }

  function leaveBody(worker, from, to = from, extra = {}) {
    return { employeeId: worker.id, leaveTypeId: paid.id, from, to, reason: 'Family function', ...extra };
  }

  async function leave(worker, from, to = from, { approve = false, ...extra } = {}) {
    const created = await ok('post', '/leaves', leaveBody(worker, from, to, extra));
    return approve ? ok('post', `/leaves/${created.id}/approve`, {}, 200) : created;
  }

  function punch(worker, date, time) {
    return ok('post', '/punches', {
      employeeCode: worker.employeeCode,
      punchedAt: `${date}T${time}:00+05:30`,
      method: 'FINGERPRINT',
      source: 'SIMULATOR',
    });
  }

  function calculate(from, to = from) {
    return ok('post', '/attendance/calculate', { from, to }, 200);
  }

  async function day(worker, date) {
    return (await ok('get', `/attendance?employeeId=${worker.id}&from=${date}&to=${date}`))[0];
  }

  async function destroy() {
    const where = { companyId };
    const users = (await prisma.user.findMany({ where, select: { id: true } })).map((row) => row.id);
    for (const model of [
      'taskActivity', 'taskProof', 'taskComment', 'taskChecklistItem', 'taskAssignee', 'task',
      'taskProjectMember', 'taskProjectLead', 'taskProject',
      'notification', 'correctionRequest',
      'punchCorrection', 'attendanceDay', 'holiday', 'leaveRequest', 'leaveBalance', 'punch',
      'employeeShiftAssignment', 'attendanceMonth',
    ]) {
      await prisma[model].deleteMany({ where });
    }
    await prisma.employee.updateMany({ where, data: { reportingManagerId: null } });
    for (const model of ['employee', 'shift', 'department', 'designation', 'leaveType', 'companySetting']) {
      await prisma[model].deleteMany({ where });
    }
    await prisma.refreshToken.deleteMany({ where: { userId: { in: users } } });
    await prisma.userSession.deleteMany({ where: { userId: { in: users } } });
    await prisma.user.deleteMany({ where });
    await prisma.company.delete({ where: { id: companyId } });
  }

  return {
    companyId, admin, platform: platform.accessToken, department, shift, paid, unpaid,
    api, ok, user, employee, allocate, balance, leaveBody, leave, punch, calculate, day, destroy,
  };
}

module.exports = { createCompanyFixture };
