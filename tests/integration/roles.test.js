const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, authHeader } = require('../helpers/auth');

const app = createApp();
const createdRoleIds = [];
let accessToken;

async function cleanupCreatedRoles() {
  if (createdRoleIds.length === 0) {
    return;
  }

  const prisma = getRequiredPrisma();
  await prisma.role.deleteMany({
    where: {
      id: { in: createdRoleIds },
      isSystem: false,
    },
  });
}

describe('Roles API', () => {
  before(async () => {
    await connectDatabase();
    const session = await loginAsAdmin(app);
    accessToken = session.accessToken;
  });

  after(async () => {
    await cleanupCreatedRoles();
    await disconnectDatabase();
  });

  it('rejects unauthenticated access', async () => {
    const response = await request(app).get('/api/v1/roles');
    assert.equal(response.status, 401);
    assert.equal(response.body.code, 'UNAUTHORIZED');
  });

  it('creates a role', async () => {
    const code = `TEST_ROLE_${Date.now()}`;
    const response = await request(app)
      .post('/api/v1/roles')
      .set(authHeader(accessToken))
      .send({
        name: 'Test Role',
        code,
        description: 'Role created by integration test',
      });

    assert.equal(response.status, 201);
    assert.equal(response.body.success, true);
    assert.equal(response.body.data.code, code);
    createdRoleIds.push(response.body.data.id);
  });

  it('rejects invalid role payload', async () => {
    const response = await request(app)
      .post('/api/v1/roles')
      .set(authHeader(accessToken))
      .send({
        name: 'A',
        code: 'invalid-code',
      });

    assert.equal(response.status, 422);
    assert.equal(response.body.code, 'VALIDATION_ERROR');
    assert.deepEqual(response.body.details, {
      formErrors: [],
      fieldErrors: {
        name: ['Name must be at least 2 characters'],
        code: ['Role code must start with a letter and contain only A-Z, 0-9, and underscore'],
      },
    });
  });

  it('reports each missing required field when no body is sent', async () => {
    const response = await request(app).post('/api/v1/roles').set(authHeader(accessToken));

    assert.equal(response.status, 422);
    assert.deepEqual(response.body.details.fieldErrors, {
      name: ['This field is required'],
      code: ['This field is required'],
    });
  });

  it('reports params, query, and form-level errors', async () => {
    const badId = await request(app).get('/api/v1/roles/not-a-uuid').set(authHeader(accessToken));
    assert.equal(badId.status, 422);
    assert.deepEqual(badId.body.details.fieldErrors, { id: ['Role id must be a valid UUID'] });

    const badQuery = await request(app)
      .get('/api/v1/roles')
      .set(authHeader(accessToken))
      .query({ pageSize: 500 });
    assert.equal(badQuery.status, 422);
    assert.deepEqual(Object.keys(badQuery.body.details.fieldErrors), ['pageSize']);

    const emptyPatch = await request(app)
      .patch('/api/v1/roles/11111111-1111-4111-8111-111111111111')
      .set(authHeader(accessToken))
      .send({});
    assert.equal(emptyPatch.status, 422);
    assert.deepEqual(emptyPatch.body.details, {
      formErrors: ['At least one field is required to update a role'],
      fieldErrors: {},
    });
  });

  it('rejects duplicate role code', async () => {
    const code = `DUP_ROLE_${Date.now()}`;
    const first = await request(app).post('/api/v1/roles').set(authHeader(accessToken)).send({
      name: 'Duplicate Role',
      code,
    });

    createdRoleIds.push(first.body.data.id);

    const second = await request(app).post('/api/v1/roles').set(authHeader(accessToken)).send({
      name: 'Duplicate Role 2',
      code,
    });

    assert.equal(second.status, 409);
    assert.equal(second.body.code, 'CONFLICT');
  });

  it('lists roles including the created role', async () => {
    const code = `LIST_ROLE_${Date.now()}`;
    const created = await request(app).post('/api/v1/roles').set(authHeader(accessToken)).send({
      name: 'List Role',
      code,
    });
    createdRoleIds.push(created.body.data.id);

    const response = await request(app)
      .get('/api/v1/roles')
      .set(authHeader(accessToken))
      .query({ search: code, page: 1, pageSize: 10 });

    assert.equal(response.status, 200);
    assert.equal(response.body.data[0].code, code);
  });

  it('returns 404 for unknown role id', async () => {
    const response = await request(app)
      .get('/api/v1/roles/11111111-1111-4111-8111-111111111111')
      .set(authHeader(accessToken));

    assert.equal(response.status, 404);
    assert.equal(response.body.code, 'NOT_FOUND');
  });

  it('updates and deactivates a custom role', async () => {
    const code = `UPD_ROLE_${Date.now()}`;
    const created = await request(app).post('/api/v1/roles').set(authHeader(accessToken)).send({
      name: 'Updatable Role',
      code,
    });
    createdRoleIds.push(created.body.data.id);

    const updated = await request(app)
      .patch(`/api/v1/roles/${created.body.data.id}`)
      .set(authHeader(accessToken))
      .send({ name: 'Updated Role' });

    assert.equal(updated.status, 200);
    assert.equal(updated.body.data.name, 'Updated Role');

    const deactivated = await request(app)
      .delete(`/api/v1/roles/${created.body.data.id}`)
      .set(authHeader(accessToken));

    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.body.data.isActive, false);
  });
});
