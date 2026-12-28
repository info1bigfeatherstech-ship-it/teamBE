const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsRole, authHeader } = require('../helpers/auth');

const BASE = '/api/v1/organization/designations';
const UNKNOWN_ID = '11111111-1111-4111-8111-111111111111';
// Marks every row of this run, so cleanup never touches real designations.
const RUN = `D${Date.now()}`;

const app = createApp();
const tokens = {};
const userIds = [];
let sequence = 0;

function uniqueDesignation(overrides = {}) {
  sequence += 1;
  return { name: `Desig ${RUN} ${sequence}`, code: `${RUN}_${sequence}`, ...overrides };
}

function send(method, path, role = 'ADMIN') {
  return request(app)[method](`${BASE}${path}`).set(authHeader(tokens[role]));
}

async function createDesignation(overrides) {
  const response = await send('post', '').send(uniqueDesignation(overrides));
  assert.equal(response.status, 201);
  return response.body.data;
}

describe('Designations API', () => {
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
    await prisma.designation.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await disconnectDatabase();
  });

  it('rejects unauthenticated access', async () => {
    assert.equal((await request(app).get(BASE)).status, 401);
    assert.equal((await request(app).post(BASE).send(uniqueDesignation())).status, 401);
  });

  it('creates a designation with normalized values', async () => {
    const response = await send('post', '').send({
      name: `  Sales   Manager ${RUN} `,
      code: `${RUN}_sm`.toLowerCase(),
      description: '  Leads the sales team  ',
    });

    assert.equal(response.status, 201);
    const { id, createdAt, updatedAt, ...designation } = response.body.data;
    assert.ok(id && createdAt && updatedAt);
    assert.deepEqual(designation, {
      name: `Sales Manager ${RUN}`,
      code: `${RUN}_SM`,
      description: 'Leads the sales team',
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
    const existing = await createDesignation();

    const sameCode = await send('post', '').send(
      uniqueDesignation({ code: existing.code.toLowerCase() })
    );
    assert.equal(sameCode.status, 409);
    assert.match(sameCode.body.message, /code/);

    const sameName = await send('post', '').send(
      uniqueDesignation({ name: existing.name.toUpperCase() })
    );
    assert.equal(sameName.status, 409);
    assert.match(sameName.body.message, /name/);
  });

  it('does not treat _ and % in a name as wildcards', async () => {
    await createDesignation({ name: `RAD ${RUN}` });
    await createDesignation({ name: `R_D ${RUN}` });
    await createDesignation({ name: `R%D ${RUN}` });
  });

  it('creates only one designation when the same name is sent in parallel', async () => {
    const name = `Parallel ${RUN}`;
    const responses = await Promise.all(
      [name, name.toLowerCase(), name.toUpperCase(), name].map((value) =>
        send('post', '').send(uniqueDesignation({ name: value }))
      )
    );

    assert.deepEqual(responses.map(({ status }) => status).sort(), [201, 409, 409, 409]);
  });

  it('lists with search, filter, sorting, and pagination', async () => {
    const tag = `${RUN}_LIST`;
    await createDesignation({ name: `List B ${RUN}`, code: `${tag}_B` });
    await createDesignation({ name: `List A ${RUN}`, code: `${tag}_A` });
    const inactive = await createDesignation({ name: `List C ${RUN}`, code: `${tag}_C` });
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

  it('searches literal underscores and percent signs', async () => {
    const marker = `W${RUN}`;
    await createDesignation({ name: `Lead_${marker}`, code: `${RUN}_W1` });
    await createDesignation({ name: `LeadX${marker}`, code: `${RUN}_W2` });
    await createDesignation({ name: `Lead%${marker}`, code: `${RUN}_W3` });

    const underscore = await send('get', '').query({ search: `_${marker}` });
    assert.equal(underscore.body.data.length, 1);
    assert.equal(underscore.body.data[0].name, `Lead_${marker}`);

    const percent = await send('get', '').query({ search: `%${marker}` });
    assert.equal(percent.body.data.length, 1);
    assert.equal(percent.body.data[0].name, `Lead%${marker}`);
  });

  it('fetches one designation and handles bad ids', async () => {
    const designation = await createDesignation();

    const found = await send('get', `/${designation.id}`);
    assert.equal(found.status, 200);
    assert.deepEqual(found.body.data, designation);

    for (const method of ['get', 'delete']) {
      assert.equal((await send(method, `/${UNKNOWN_ID}`)).status, 404);
      assert.equal((await send(method, '/not-a-uuid')).status, 422);
    }
    assert.equal((await send('patch', `/${UNKNOWN_ID}`).send({ name: 'Any name' })).status, 404);
  });

  it('updates only the fields that were sent', async () => {
    const designation = await createDesignation({ description: 'Before' });

    const renamed = await send('patch', `/${designation.id}`).send({ name: `Renamed ${RUN}` });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.data.name, `Renamed ${RUN}`);
    assert.equal(renamed.body.data.code, designation.code);
    assert.equal(renamed.body.data.description, 'Before');

    const recased = await send('patch', `/${designation.id}`).send({
      name: `RENAMED ${RUN}`,
      code: designation.code,
      description: null,
    });
    assert.equal(recased.status, 200);
    assert.equal(recased.body.data.name, `RENAMED ${RUN}`);
    assert.equal(recased.body.data.description, null);
  });

  it('rejects empty, invalid, and conflicting updates', async () => {
    const first = await createDesignation();
    const second = await createDesignation();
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
    const designation = await createDesignation();

    const deactivated = await send('delete', `/${designation.id}`);
    assert.equal(deactivated.status, 200);
    assert.equal(deactivated.body.data.isActive, false);
    assert.equal((await send('delete', `/${designation.id}`)).status, 409);
    assert.equal((await send('get', `/${designation.id}`)).status, 200);

    const activated = await send('patch', `/${designation.id}`).send({ isActive: true });
    assert.equal(activated.status, 200);
    assert.equal(activated.body.data.isActive, true);
  });

  it('returns one success and one conflict when deactivate is sent in parallel', async () => {
    const designation = await createDesignation();
    const responses = await Promise.all([
      send('delete', `/${designation.id}`),
      send('delete', `/${designation.id}`),
    ]);

    assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 409]);
  });

  for (const [role, { read, write }] of Object.entries({
    HR: { read: 200, write: true },
    MANAGER: { read: 200, write: false },
    EMPLOYEE: { read: 403, write: false },
  })) {
    it(`gives ${role} only its own permissions`, async () => {
      const designation = await createDesignation();
      const path = `/${designation.id}`;

      assert.equal((await send('get', '', role)).status, read);
      assert.equal((await send('get', path, role)).status, read);
      assert.equal(
        (await send('post', '', role).send(uniqueDesignation())).status,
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
