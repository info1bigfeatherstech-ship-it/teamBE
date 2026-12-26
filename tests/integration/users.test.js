const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, authHeader } = require('../helpers/auth');

const app = createApp();
const createdUserIds = [];
let accessToken;
let employeeRoleId;

describe('Users API', () => {
  before(async () => {
    await connectDatabase();
    const session = await loginAsAdmin(app);
    accessToken = session.accessToken;

    const prisma = getRequiredPrisma();
    const employeeRole = await prisma.role.findUnique({ where: { code: 'EMPLOYEE' } });
    employeeRoleId = employeeRole.id;
  });

  after(async () => {
    if (createdUserIds.length > 0) {
      const prisma = getRequiredPrisma();
      await prisma.refreshToken.deleteMany({ where: { userId: { in: createdUserIds } } });
      await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    }
    await disconnectDatabase();
  });

  it('rejects unauthenticated user list', async () => {
    const response = await request(app).get('/api/v1/users');
    assert.equal(response.status, 401);
  });

  it('creates a user', async () => {
    const email = `user.${Date.now()}@teamcentro.local`;
    const response = await request(app)
      .post('/api/v1/users')
      .set(authHeader(accessToken))
      .send({
        email,
        password: 'User@1234',
        firstName: 'Test',
        lastName: 'User',
        roleId: employeeRoleId,
      });

    assert.equal(response.status, 201);
    assert.equal(response.body.data.email, email);
    assert.equal(response.body.data.passwordHash, undefined);
    createdUserIds.push(response.body.data.id);
  });

  it('rejects weak password and duplicate email', async () => {
    const email = `dup.${Date.now()}@teamcentro.local`;

    const weak = await request(app)
      .post('/api/v1/users')
      .set(authHeader(accessToken))
      .send({
        email,
        password: 'weak',
        firstName: 'Weak',
        lastName: 'User',
        roleId: employeeRoleId,
      });

    assert.equal(weak.status, 422);

    const first = await request(app)
      .post('/api/v1/users')
      .set(authHeader(accessToken))
      .send({
        email,
        password: 'User@1234',
        firstName: 'Dup',
        lastName: 'User',
        roleId: employeeRoleId,
      });

    createdUserIds.push(first.body.data.id);

    const duplicate = await request(app)
      .post('/api/v1/users')
      .set(authHeader(accessToken))
      .send({
        email,
        password: 'User@1234',
        firstName: 'Dup',
        lastName: 'Two',
        roleId: employeeRoleId,
      });

    assert.equal(duplicate.status, 409);
  });

  it('lists and fetches created user', async () => {
    const email = `list.${Date.now()}@teamcentro.local`;
    const created = await request(app)
      .post('/api/v1/users')
      .set(authHeader(accessToken))
      .send({
        email,
        password: 'User@1234',
        firstName: 'List',
        lastName: 'User',
        roleId: employeeRoleId,
      });

    createdUserIds.push(created.body.data.id);

    const list = await request(app)
      .get('/api/v1/users')
      .set(authHeader(accessToken))
      .query({ search: email });

    assert.equal(list.status, 200);
    assert.equal(list.body.data[0].email, email);

    const one = await request(app)
      .get(`/api/v1/users/${created.body.data.id}`)
      .set(authHeader(accessToken));

    assert.equal(one.status, 200);
    assert.equal(one.body.data.id, created.body.data.id);
  });
});
