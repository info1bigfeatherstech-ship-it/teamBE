const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, authHeader } = require('../helpers/auth');

const BASE = '/api/v1/organization/departments';
const UNKNOWN_ID = '11111111-1111-4111-8111-111111111111';
// Marks every row of this run, so cleanup never touches real departments.
const RUN = `T${Date.now()}`;

const app = createApp();
const tokens = {};
const userIds = [];
let sequence = 0;

function uniqueDepartment(overrides = {}) {
  sequence += 1;
  return { name: `Dept ${RUN} ${sequence}`, code: `${RUN}_${sequence}`, ...overrides };
}

function send(method, path, role = 'ADMIN') {
  return request(app)[method](`${BASE}${path}`).set(authHeader(tokens[role]));
}

async function createDepartment(overrides) {
  const response = await send('post', '').send(uniqueDepartment(overrides));
  assert.equal(response.status, 201);
  return response.body.data;
}

describe('Departments API', () => {
  before(async () => {
    await connectDatabase();
    tokens.ADMIN = (await loginAsAdmin(app)).accessToken;

    for (const role of ['HR', 'MANAGER', 'EMPLOYEE']) {
      const session = await loginAsRole(app, role);
      tokens[role] = session.accessToken;
      userIds.push(session.user.id);
    }
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    await prisma.department.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await disconnectDatabase();
  });

  it('rejects unauthenticated access', async () => {
    assert.equal((await request(app).get(BASE)).status, 401);
    assert.equal((await request(app).post(BASE).send(uniqueDepartment())).status, 401);
  });

  it('creates a department with normalized values', async () => {
    const response = await send('post', '').send({
      name: `  Human   Resources ${RUN} `,
      code: `${RUN}_hr`.toLowerCase(),
      description: '  People team  ',
    });

    assert.equal(response.status, 201);
    const { id, createdAt, updatedAt, ...department } = response.body.data;
    assert.ok(id && createdAt && updatedAt);
    assert.deepEqual(department, {
      name: `Human Resources ${RUN}`,
      code: `${RUN}_HR`,
      description: 'People team',
      isActive: true,
    });
  });

  it('reports every invalid field by name', async () => {
    const invalid = await send('post', '').send({
      name: ' A ',
      code: '1-bad',
      description: 'x'.repeat(256),
    });
    assert.equal(invalid.status, 422);
    assert.deepEqual(Object.keys(invalid.body.details.fieldErrors).sort(), [
      'code',
      'description',
      'name',
    ]);

    const missing = await send('post', '');
    assert.equal(missing.status, 422);
    assert.deepEqual(missing.body.details.fieldErrors, {
      name: ['This field is required'],
      code: ['This field is required'],
    });
  });

  it('rejects a duplicate code and a name that differs only in case', async () => {
    const existing = await createDepartment();

    const sameCode = await send('post', '').send(
      uniqueDepartment({ code: existing.code.toLowerCase() })
    );
    assert.equal(sameCode.status, 409);
    assert.match(sameCode.body.message, /code/);

    const sameName = await send('post', '').send(
      uniqueDepartment({ name: existing.name.toUpperCase() })
    );
    assert.equal(sameName.status, 409);
    assert.match(sameName.body.message, /name/);
  });

  it('does not treat _ and % in a name as wildcards', async () => {
    await createDepartment({ name: `RAD ${RUN}` });
    await createDepartment({ name: `R_D ${RUN}` });
    await createDepartment({ name: `R%D ${RUN}` });
  });

  it('creates only one department when the same name is sent in parallel', async () => {
    const name = `Parallel ${RUN}`;
    const responses = await Promise.all(
      [name, name.toLowerCase(), name.toUpperCase(), name].map((value) =>
        send('post', '').send(uniqueDepartment({ name: value }))
      )
    );

    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409, 409, 409]);
  });

  it('lists with search, filter, sorting, and pagination', async () => {
    const tag = `${RUN}_LIST`;
    await createDepartment({ name: `List B ${RUN}`, code: `${tag}_B` });
    await createDepartment({ name: `List A ${RUN}`, code: `${tag}_A` });
    const inactive = await createDepartment({ name: `List C ${RUN}`, code: `${tag}_C` });
    await send('delete', `/${inactive.id}`);
    const codes = (response) => response.body.data.map(({ code }) => code.slice(-1));

    const all = await send('get', '').query({ search: tag.toLowerCase() });
    assert.equal(all.status, 200);
    assert.deepEqual(codes(all), ['A', 'B', 'C']);

    const active = await send('get', '').query({ search: tag, isActive: 'true', sortOrder: 'desc' });
    assert.deepEqual(codes(active), ['B', 'A']);

    const secondPage = await send('get', '').query({ search: tag, page: 2, pageSize: 2 });
    assert.deepEqual(codes(secondPage), ['C']);
    assert.deepEqual(secondPage.body.meta, { page: 2, pageSize: 2, total: 3, totalPages: 2 });

    const badQuery = await send('get', '').query({ sortBy: 'password', pageSize: 500 });
    assert.equal(badQuery.status, 422);
    assert.deepEqual(Object.keys(badQuery.body.details.fieldErrors).sort(), ['pageSize', 'sortBy']);
  });

  it('fetches one department and handles bad ids', async () => {
    const department = await createDepartment();

    const found = await send('get', `/${department.id}`);
    assert.equal(found.status, 200);
    assert.deepEqual(found.body.data, department);

    for (const method of ['get', 'delete']) {
      assert.equal((await send(method, `/${UNKNOWN_ID}`)).status, 404);
      assert.equal((await send(method, '/not-a-uuid')).status, 422);
    }
    assert.equal((await send('patch', `/${UNKNOWN_ID}`).send({ name: 'Any name' })).status, 404);
  });

  it('updates only the fields that were sent', async () => {
    const department = await createDepartment({ description: 'Before' });

    const renamed = await send('patch', `/${department.id}`).send({ name: `Renamed ${RUN}` });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.data.name, `Renamed ${RUN}`);
    assert.equal(renamed.body.data.code, department.code);
    assert.equal(renamed.body.data.description, 'Before');

    const recased = await send('patch', `/${department.id}`).send({
      name: `RENAMED ${RUN}`,
      code: department.code,
      description: null,
    });
    assert.equal(recased.status, 200);
    assert.equal(recased.body.data.name, `RENAMED ${RUN}`);
    assert.equal(recased.body.data.description, null);
  });

  it('rejects empty, invalid, and conflicting updates', async () => {
    const first = await createDepartment();
    const second = await createDepartment();
    const update = (body) => send('patch', `/${second.id}`).send(body);

    const empty = await update({});
    assert.equal(empty.status, 422);
    assert.equal(empty.body.details.formErrors.length, 1);

    const badFlag = await update({ isActive: 'yes' });
    assert.equal(badFlag.status, 422);
    assert.deepEqual(badFlag.body.details.fieldErrors, {
      isActive: ['isActive must be true or false'],
    });

    assert.equal((await update({ code: first.code })).status, 409);
    assert.equal((await update({ name: first.name.toLowerCase() })).status, 409);
  });

  it('deactivates without deleting and can activate again', async () => {
    const department = await createDepartment();

    const deactivated = await send('delete', `/${department.id}`);
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.body.data.isActive, false);
    assert.equal((await send('delete', `/${department.id}`)).status, 409);
    assert.equal((await send('get', `/${department.id}`)).status, 200);

    const activated = await send('patch', `/${department.id}`).send({ isActive: true });
    assert.equal(activated.status, 200);
    assert.equal(activated.body.data.isActive, true);
  });

  for (const [role, { read, write }] of Object.entries({
    HR: { read: 200, write: true },
    MANAGER: { read: 200, write: false },
    EMPLOYEE: { read: 403, write: false },
  })) {
    it(`gives ${role} only its own permissions`, async () => {
      const department = await createDepartment();
      const path = `/${department.id}`;

      assert.equal((await send('get', '', role)).status, read);
      assert.equal((await send('get', path, role)).status, read);
      assert.equal(
        (await send('post', '', role).send(uniqueDepartment())).status,
        write ? 201 : 403
      );
      assert.equal(
        (await send('patch', path, role).send({ description: 'Edited' })).status,
        write ? 200 : 403
      );
      assert.equal((await send('delete', path, role)).status, write ? 200 : 403);
    });
  }
});
