const crypto = require('node:crypto');
const request = require('supertest');
const { getRequiredPrisma } = require('../../src/config/database');
const { hashPassword } = require('../../src/common/security/password');

const DEFAULT_COMPANY_CODE = process.env.COMPANY_CODE || 'TEAMCENTRO';

async function getDefaultCompany() {
  const company = await getRequiredPrisma().company.findUnique({
    where: { code: DEFAULT_COMPANY_CODE },
  });
  if (!company) {
    throw new Error(`Default company ${DEFAULT_COMPANY_CODE} is missing. Run the companies migration and seed.`);
  }
  return company;
}

async function loginAsAdmin(app) {
  const response = await request(app).post('/api/v1/auth/login').send({
    companyCode: DEFAULT_COMPANY_CODE,
    email: process.env.ADMIN_EMAIL || 'admin@teamcentro.local',
    password: process.env.ADMIN_PASSWORD || 'Admin@12345',
  });

  if (response.status !== 200) {
    throw new Error(`Admin login failed: ${response.status} ${JSON.stringify(response.body)}`);
  }

  return {
    accessToken: response.body.data.accessToken,
    user: response.body.data.user,
  };
}

function login(app, email, password, companyCode = DEFAULT_COMPANY_CODE) {
  const body = { email, password };
  if (companyCode) {
    body.companyCode = companyCode;
  }
  return request(app).post('/api/v1/auth/login').send(body);
}

async function loginAsPlatformAdmin(app) {
  const response = await login(
    app,
    process.env.PLATFORM_ADMIN_EMAIL || 'platform@teamcentro.local',
    process.env.PLATFORM_ADMIN_PASSWORD || 'Platform@12345',
    null
  );

  if (response.status !== 200) {
    throw new Error(`Platform admin login failed: ${response.status} ${JSON.stringify(response.body)}`);
  }

  return {
    accessToken: response.body.data.accessToken,
    user: response.body.data.user,
  };
}

/** Creates a user with the given system role and logs in. The caller deletes user.id afterwards. */
async function loginAsRole(app, roleCode) {
  const prisma = getRequiredPrisma();
  const password = 'RoleUser@123';
  const role = await prisma.role.findUnique({ where: { code: roleCode } });
  const company = await getDefaultCompany();
  const user = await prisma.user.create({
    data: {
      companyId: company.id,
      email: `${roleCode.toLowerCase()}.${crypto.randomUUID()}@teamcentro.local`,
      passwordHash: await hashPassword(password),
      firstName: 'Role',
      lastName: 'Tester',
      roleId: role.id,
    },
  });
  const response = await login(app, user.email, password);

  if (response.status !== 200) {
    throw new Error(`${roleCode} login failed: ${response.status} ${JSON.stringify(response.body)}`);
  }

  return { user, accessToken: response.body.data.accessToken };
}

function getRefreshSetCookie(response) {
  const cookies = response.headers['set-cookie'] || [];
  return cookies.find((cookie) => cookie.startsWith('refreshToken=')) || null;
}

function getRefreshCookie(response) {
  const setCookie = getRefreshSetCookie(response);
  return setCookie ? setCookie.split(';')[0] : null;
}

function authHeader(token) {
  return { Authorization: `Bearer ${token}` };
}

module.exports = {
  DEFAULT_COMPANY_CODE,
  getDefaultCompany,
  loginAsAdmin,
  loginAsPlatformAdmin,
  login,
  loginAsRole,
  authHeader,
  getRefreshSetCookie,
  getRefreshCookie,
};
