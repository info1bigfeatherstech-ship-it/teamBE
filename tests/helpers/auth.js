const crypto = require('node:crypto');
const request = require('supertest');
const { getRequiredPrisma } = require('../../src/config/database');
const { hashPassword } = require('../../src/common/security/password');

async function loginAsAdmin(app) {
  const response = await request(app).post('/api/v1/auth/login').send({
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

function login(app, email, password) {
  return request(app).post('/api/v1/auth/login').send({ email, password });
}

/** Creates a user with the given system role and logs in. The caller deletes user.id afterwards. */
async function loginAsRole(app, roleCode) {
  const prisma = getRequiredPrisma();
  const password = 'RoleUser@123';
  const role = await prisma.role.findUnique({ where: { code: roleCode } });
  const user = await prisma.user.create({
    data: {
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
  loginAsAdmin,
  login,
  loginAsRole,
  authHeader,
  getRefreshSetCookie,
  getRefreshCookie,
};
