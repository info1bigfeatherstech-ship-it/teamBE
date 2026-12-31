process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsPlatformAdmin, login, authHeader } = require('../helpers/auth');
const { runWithTenant, runWithRlsBypass } = require('../../src/common/tenant/context');

const app = createApp();
const createdCompanyIds = [];
let platform;
let teamAdmin;
let other;
let fixtures;

function uniqueCode() {
  return `I${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

async function activateAdmin(email, companyId) {
  const prisma = getRequiredPrisma();
  const adminUser = await prisma.user.findFirst({ where: { email, companyId } });
  await prisma.user.update({
    where: { id: adminUser.id },
    data: { mustChangePassword: false, temporaryPasswordExpiresAt: null },
  });
}

describe('Tenant isolation', () => {
  before(async () => {
    await connectDatabase();
    platform = await loginAsPlatformAdmin(app);
    teamAdmin = await loginAsAdmin(app);

    const code = uniqueCode();
    const email = `admin.${code.toLowerCase()}@example.local`;
    const created = await request(app)
      .post('/api/v1/companies')
      .set(authHeader(platform.accessToken))
      .send({
        name: `Isolation ${code}`,
        code,
        admin: {
          email,
          firstName: 'Other',
          lastName: 'Admin',
          password: 'CompanyAdmin@123',
        },
      });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    createdCompanyIds.push(created.body.data.company.id);
    await activateAdmin(email, created.body.data.company.id);

    const signedIn = await login(app, email, 'CompanyAdmin@123', code);
    assert.equal(signedIn.status, 200);
    other = {
      companyId: created.body.data.company.id,
      token: signedIn.body.data.accessToken,
    };

    const department = await request(app)
      .post('/api/v1/organization/departments')
      .set(authHeader(other.token))
      .send({ name: 'Other Sales', code: 'OTH_SALES' });
    const designation = await request(app)
      .post('/api/v1/organization/designations')
      .set(authHeader(other.token))
      .send({ name: 'Other Manager', code: 'OTH_MGR' });
    const shift = await request(app)
      .post('/api/v1/shifts')
      .set(authHeader(other.token))
      .send({
        name: 'Other Day',
        code: 'OTH_DAY',
        startTime: '09:00',
        endTime: '18:00',
      });
    const employee = await request(app)
      .post('/api/v1/employees')
      .set(authHeader(other.token))
      .send({
        employeeCode: 'OTH-1',
        firstName: 'Other',
        lastName: 'Worker',
        email: 'worker.other@example.local',
        departmentId: department.body.data.id,
        designationId: designation.body.data.id,
        dateOfJoining: '2026-04-01',
        employmentType: 'FULL_TIME',
      });
    const leaveType = await request(app)
      .post('/api/v1/leaves/types')
      .set(authHeader(other.token))
      .send({ name: 'Other Casual', code: 'OTH_CL' });

    assert.equal(department.status, 201, JSON.stringify(department.body));
    assert.equal(designation.status, 201, JSON.stringify(designation.body));
    assert.equal(shift.status, 201, JSON.stringify(shift.body));
    assert.equal(employee.status, 201, JSON.stringify(employee.body));
    assert.equal(leaveType.status, 201, JSON.stringify(leaveType.body));

    const task = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(other.token))
      .send({
        title: 'Other company task',
        assignScope: 'USERS',
        assigneeIds: [employee.body.data.id],
      });
    assert.equal(task.status, 201, JSON.stringify(task.body));

    fixtures = {
      department: department.body.data,
      designation: designation.body.data,
      shift: shift.body.data,
      employee: employee.body.data,
      leaveType: leaveType.body.data,
      task: task.body.data,
    };
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    if (createdCompanyIds.length > 0) {
      const employees = await prisma.employee.findMany({
        where: { companyId: { in: createdCompanyIds } },
        select: { id: true, userId: true },
      });
      const employeeIds = employees.map((employee) => employee.id);
      const users = await prisma.user.findMany({
        where: { companyId: { in: createdCompanyIds } },
        select: { id: true },
      });
      const userIds = users.map((user) => user.id);
      await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: employeeIds } } });
      await prisma.employeeShiftAssignment.deleteMany({ where: { employeeId: { in: employeeIds } } });
      await prisma.taskActivity.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.taskProof.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.taskComment.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.taskChecklistItem.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.taskAssignee.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.task.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.taskProjectMember.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.taskProjectLead.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.taskProject.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
      await prisma.shift.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.department.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.designation.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.leaveType.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.companySetting.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
    }
    await disconnectDatabase();
  });

  it('hides another company records behind 404', async () => {
    const paths = [
      `/api/v1/organization/departments/${fixtures.department.id}`,
      `/api/v1/organization/designations/${fixtures.designation.id}`,
      `/api/v1/shifts/${fixtures.shift.id}`,
      `/api/v1/employees/${fixtures.employee.id}`,
      `/api/v1/leaves/types/${fixtures.leaveType.id}`,
      `/api/v1/tasks/${fixtures.task.id}`,
    ];

    for (const path of paths) {
      const response = await request(app).get(path).set(authHeader(teamAdmin.accessToken));
      assert.equal(response.status, 404, path);
    }
  });

  it('refuses to attach another company department to an employee', async () => {
    const ownDepartment = await request(app)
      .post('/api/v1/organization/departments')
      .set(authHeader(teamAdmin.accessToken))
      .send({ name: 'Team Isolation', code: `TISO_${Date.now()}` });
    const ownDesignation = await request(app)
      .post('/api/v1/organization/designations')
      .set(authHeader(teamAdmin.accessToken))
      .send({ name: 'Team Isolation Title', code: `TISO_D_${Date.now()}` });
    assert.equal(ownDepartment.status, 201);
    assert.equal(ownDesignation.status, 201);

    const created = await request(app)
      .post('/api/v1/employees')
      .set(authHeader(teamAdmin.accessToken))
      .send({
        employeeCode: `TISO-${Date.now()}`,
        firstName: 'Team',
        lastName: 'Worker',
        email: `tiso.${Date.now()}@teamcentro.local`,
        departmentId: fixtures.department.id,
        designationId: ownDesignation.body.data.id,
        dateOfJoining: '2026-04-01',
        employmentType: 'FULL_TIME',
      });
    assert.equal(created.status, 404);

    const prisma = getRequiredPrisma();
    await prisma.department.delete({ where: { id: ownDepartment.body.data.id } });
    await prisma.designation.delete({ where: { id: ownDesignation.body.data.id } });
  });

  it('keeps raw department reads inside the active company', async () => {
    const prisma = getRequiredPrisma();
    const teamCompany = await prisma.company.findUnique({ where: { code: 'TEAMCENTRO' } });

    const visible = await runWithTenant({ companyId: teamCompany.id }, async () =>
      prisma.$queryRaw`SELECT id, company_id AS "companyId" FROM departments`
    );
    assert.equal(
      visible.some((row) => row.id === fixtures.department.id),
      false
    );
    assert.ok(visible.every((row) => row.companyId === teamCompany.id));

    const hidden = await runWithTenant({ companyId: teamCompany.id }, async () =>
      prisma.$queryRaw`SELECT id FROM departments WHERE id = ${fixtures.department.id}::uuid`
    );
    assert.equal(hidden.length, 0);

    const hiddenTasks = await runWithTenant({ companyId: teamCompany.id }, async () =>
      prisma.$queryRaw`SELECT id FROM tasks WHERE id = ${fixtures.task.id}::uuid`
    );
    assert.equal(hiddenTasks.length, 0);
  });

  it('rejects a cross-company department foreign key at the database', async () => {
    const prisma = getRequiredPrisma();
    const teamCompany = await prisma.company.findUnique({ where: { code: 'TEAMCENTRO' } });
    const teamDesignation = await prisma.designation.findFirst({
      where: { companyId: teamCompany.id },
    });
    assert.ok(teamDesignation);

    await assert.rejects(
      () =>
        runWithRlsBypass(() =>
          prisma.employee.create({
            data: {
              companyId: teamCompany.id,
              employeeCode: `FK-${Date.now()}`,
              firstName: 'Cross',
              lastName: 'Tenant',
              email: `fk.${Date.now()}@teamcentro.local`,
              departmentId: fixtures.department.id,
              designationId: teamDesignation.id,
              dateOfJoining: new Date('2026-04-01T00:00:00.000Z'),
              employmentType: 'FULL_TIME',
            },
          })
        ),
      (error) => error.code === 'P2003' || error.code === '23503' || /foreign key/i.test(error.message)
    );
  });
});
