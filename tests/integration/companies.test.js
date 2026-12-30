process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const {
  loginAsAdmin,
  loginAsPlatformAdmin,
  login,
  authHeader,
  DEFAULT_COMPANY_CODE,
} = require('../helpers/auth');

const app = createApp();
const createdCompanyIds = [];
let platform;
let teamAdmin;

function uniqueCode() {
  return `C${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
}

async function createCompany(overrides = {}) {
  const code = overrides.code || uniqueCode();
  const email = overrides.email || `admin.${code.toLowerCase()}@example.local`;
  const response = await request(app)
    .post('/api/v1/companies')
    .set(authHeader(platform.accessToken))
    .send({
      name: overrides.name || `Company ${code}`,
      code,
      timezone: overrides.timezone || 'Asia/Kolkata',
      admin: {
        email,
        firstName: 'Company',
        lastName: 'Admin',
        password: 'CompanyAdmin@123',
      },
    });
  if (response.status === 201) {
    createdCompanyIds.push(response.body.data.company.id);
  }
  return { response, code, email };
}

describe('Companies API', () => {
  before(async () => {
    await connectDatabase();
    platform = await loginAsPlatformAdmin(app);
    teamAdmin = await loginAsAdmin(app);
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    if (createdCompanyIds.length > 0) {
      const users = await prisma.user.findMany({
        where: { companyId: { in: createdCompanyIds } },
        select: { id: true },
      });
      const userIds = users.map((user) => user.id);
      await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.department.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.leaveType.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.companySetting.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
    }
    await disconnectDatabase();
  });

  it('lets a company user read only its own company', async () => {
    const mine = await request(app).get('/api/v1/companies/me').set(authHeader(teamAdmin.accessToken));
    assert.equal(mine.status, 200);
    assert.equal(mine.body.data.code, DEFAULT_COMPANY_CODE);

    const list = await request(app).get('/api/v1/companies').set(authHeader(teamAdmin.accessToken));
    assert.equal(list.status, 403);
  });

  it('blocks a platform admin from company business APIs', async () => {
    const response = await request(app).get('/api/v1/employees').set(authHeader(platform.accessToken));
    assert.equal(response.status, 403);
  });

  it('creates a company with default leave types and a first admin', async () => {
    const { response, code, email } = await createCompany();
    assert.equal(response.status, 201);
    assert.equal(response.body.data.company.code, code);
    assert.equal(response.body.data.admin.email, email);
    assert.equal(response.body.data.admin.mustChangePassword, true);

    const leaveTypes = await getRequiredPrisma().leaveType.findMany({
      where: { companyId: response.body.data.company.id },
    });
    assert.equal(leaveTypes.length, 4);

    const settings = await getRequiredPrisma().companySetting.findFirst({
      where: { companyId: response.body.data.company.id },
    });
    assert.ok(settings);
    assert.equal(settings.attendanceFullDayPercent, 75);
    assert.equal(settings.attendanceHalfDayPercent, 40);
    assert.equal(settings.leaveHalfDayEnabled, true);
    assert.equal(settings.attendanceShortDayEnabled, false);
    assert.equal(settings.leaveShortEnabled, false);
    assert.equal(settings.leaveHourlyEnabled, false);
    assert.equal(settings.payrollDayBasis, 'CALENDAR');
    const casual = leaveTypes.find((type) => type.code === 'CL');
    assert.equal(casual.allowShortLeave, true);
    assert.equal(casual.allowHourlyLeave, true);

    const signedIn = await login(app, email, 'CompanyAdmin@123', code);
    assert.equal(signedIn.status, 200);
    assert.equal(signedIn.body.data.user.mustChangePassword, true);

    const blocked = await request(app)
      .get('/api/v1/companies/me')
      .set(authHeader(signedIn.body.data.accessToken));
    assert.equal(blocked.status, 403);
  });

  it('keeps departments isolated between companies', async () => {
    const { response, code, email } = await createCompany();
    assert.equal(response.status, 201);

    const prisma = getRequiredPrisma();
    const adminUser = await prisma.user.findFirst({
      where: { email, companyId: response.body.data.company.id },
    });
    await prisma.user.update({
      where: { id: adminUser.id },
      data: { mustChangePassword: false, temporaryPasswordExpiresAt: null },
    });

    const otherLogin = await login(app, email, 'CompanyAdmin@123', code);
    assert.equal(otherLogin.status, 200);

    const created = await request(app)
      .post('/api/v1/organization/departments')
      .set(authHeader(otherLogin.body.data.accessToken))
      .send({ name: 'Isolated Sales', code: 'ISO_SALES' });
    assert.equal(created.status, 201);

    const teamList = await request(app)
      .get('/api/v1/organization/departments')
      .query({ pageSize: 100 })
      .set(authHeader(teamAdmin.accessToken));
    assert.equal(teamList.status, 200);
    assert.equal(
      teamList.body.data.some((department) => department.id === created.body.data.id),
      false
    );

    const crossRead = await request(app)
      .get(`/api/v1/organization/departments/${created.body.data.id}`)
      .set(authHeader(teamAdmin.accessToken));
    assert.equal(crossRead.status, 404);

    const sameCode = await request(app)
      .post('/api/v1/organization/departments')
      .set(authHeader(teamAdmin.accessToken))
      .send({ name: 'Team Sales Copy', code: 'ISO_SALES' });
    assert.equal(sameCode.status, 201);
    await prisma.department.delete({ where: { id: sameCode.body.data.id } });
    await prisma.department.delete({ where: { id: created.body.data.id } });
  });

  it('rejects a duplicate company code', async () => {
    const first = await createCompany();
    assert.equal(first.response.status, 201);
    const second = await createCompany({ code: first.code });
    assert.equal(second.response.status, 409);
  });

  it('deactivates a company and then refuses its logins', async () => {
    const { response, code, email } = await createCompany();
    assert.equal(response.status, 201);
    const companyId = response.body.data.company.id;

    const prisma = getRequiredPrisma();
    const adminUser = await prisma.user.findFirst({ where: { email, companyId } });
    await prisma.user.update({
      where: { id: adminUser.id },
      data: { mustChangePassword: false, temporaryPasswordExpiresAt: null },
    });

    const patched = await request(app)
      .patch(`/api/v1/companies/${companyId}`)
      .set(authHeader(platform.accessToken))
      .send({ isActive: false });
    assert.equal(patched.status, 200);
    assert.equal(patched.body.data.isActive, false);

    const signedIn = await login(app, email, 'CompanyAdmin@123', code);
    assert.equal(signedIn.status, 403);
  });
});
