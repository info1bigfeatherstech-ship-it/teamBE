// These tests send many wrong passwords from one IP; the limiter has its own test below.
process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const request = require('supertest');
const createApp = require('../../src/app');
const env = require('../../src/config/env');
const { createSocketServer } = require('../../src/config/socket');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { hashToken } = require('../../src/common/security/token');
const { hashPassword } = require('../../src/common/security/password');
const { purgeEndedSessions } = require('../../src/jobs/maintenance/session-cleanup.job');
const usersModel = require('../../src/modules/users/models/users.model');
const rolesModel = require('../../src/modules/roles/models/roles.model');
const usersService = require('../../src/modules/users/services/users.service');
const { loginAsAdmin, login, authHeader, getRefreshCookie, getDefaultCompany } = require('../helpers/auth');

const PASSWORD = 'Settled@123';
const TEMPORARY_PASSWORD = 'Temporary@123';

const app = createApp();
const createdUserIds = [];
const roleIds = {};
let admin;
let sequence = 0;

function me(accessToken) {
  return request(app).get('/api/v1/auth/me').set(authHeader(accessToken));
}

function refresh(cookie) {
  return request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
}

/** A user who has already replaced the admin's temporary password. */
async function createSettledUser(roleCode, overrides = {}) {
  const company = await getDefaultCompany();
  const user = await getRequiredPrisma().user.create({
    data: {
      companyId: company.id,
      email: `session.${Date.now()}.${(sequence += 1)}@teamcentro.local`,
      passwordHash: await hashPassword(PASSWORD),
      firstName: 'Session',
      lastName: 'Tester',
      roleId: roleIds[roleCode],
      ...overrides,
    },
  });
  createdUserIds.push(user.id);
  return user;
}

async function loginSettledUser(roleCode) {
  const user = await createSettledUser(roleCode);
  const response = await login(app, user.email, PASSWORD);
  assert.equal(response.status, 200);
  return {
    user,
    accessToken: response.body.data.accessToken,
    cookie: getRefreshCookie(response),
  };
}

describe('Sessions and passwords', () => {
  before(async () => {
    await connectDatabase();
    const roles = await getRequiredPrisma().role.findMany({ where: { isSystem: true } });
    roles.forEach((role) => {
      roleIds[role.code] = role.id;
    });
    admin = await loginAsAdmin(app);
  });

  after(async () => {
    await getRequiredPrisma().user.deleteMany({ where: { id: { in: createdUserIds } } });
    await disconnectDatabase();
  });

  for (const [roleCode, rolesStatus] of [
    ['HR', 200],
    ['MANAGER', 403],
    ['EMPLOYEE', 403],
  ]) {
    it(`lets ${roleCode} log in and out with only its own permissions`, async () => {
      const { user, accessToken, cookie } = await loginSettledUser(roleCode);

      const profile = await me(accessToken);
      assert.equal(profile.status, 200);
      assert.equal(profile.body.data.email, user.email);
      assert.equal(profile.body.data.role.code, roleCode);

      const roles = await request(app).get('/api/v1/roles').set(authHeader(accessToken));
      assert.equal(roles.status, rolesStatus);

      const createRole = await request(app)
        .post('/api/v1/roles')
        .set(authHeader(accessToken))
        .send({ name: 'Not Allowed', code: 'NOT_ALLOWED' });
      assert.equal(createRole.status, 403);

      const users = await request(app).get('/api/v1/users').set(authHeader(accessToken));
      assert.equal(users.status, 403);

      const reset = await request(app)
        .post(`/api/v1/users/${admin.user.id}/reset-password`)
        .set(authHeader(accessToken))
        .send({ temporaryPassword: TEMPORARY_PASSWORD });
      assert.equal(reset.status, 403);

      const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
      assert.equal(logout.status, 200);
      assert.equal((await me(accessToken)).status, 401);
      assert.equal((await refresh(cookie)).status, 401);
    });
  }

  it('logs out only the current device', async () => {
    const first = await loginSettledUser('EMPLOYEE');
    const second = await login(app, first.user.email, PASSWORD);

    await request(app).post('/api/v1/auth/logout').set('Cookie', first.cookie);

    assert.equal((await me(first.accessToken)).status, 401);
    assert.equal((await me(second.body.data.accessToken)).status, 200);
    assert.equal((await refresh(getRefreshCookie(second))).status, 200);
  });

  it('logs out with only the access token', async () => {
    const { accessToken, cookie } = await loginSettledUser('EMPLOYEE');

    const logout = await request(app).post('/api/v1/auth/logout').set(authHeader(accessToken));

    assert.equal(logout.status, 200);
    assert.equal((await me(accessToken)).status, 401);
    assert.equal((await refresh(cookie)).status, 401);
  });

  it('rejects a correctly signed token that has no session', async () => {
    const token = jwt.sign({ sub: admin.user.id, type: 'access' }, env.jwt.accessSecret);
    assert.equal((await me(token)).status, 401);
  });

  it('issues one successor when the same refresh token is used in parallel', async () => {
    const { accessToken, cookie } = await loginSettledUser('EMPLOYEE');

    const responses = await Promise.all([refresh(cookie), refresh(cookie), refresh(cookie)]);
    const statuses = responses.map((response) => response.status).sort();

    assert.deepEqual(statuses, [200, 409, 409]);
    assert.equal((await me(accessToken)).status, 200);
  });

  it('ends the session when an old refresh token is replayed later', async () => {
    const { cookie } = await loginSettledUser('EMPLOYEE');
    const rotated = await refresh(cookie);
    await getRequiredPrisma().refreshToken.update({
      where: { tokenHash: hashToken(cookie.split('=')[1]) },
      data: { revokedAt: new Date(Date.now() - 60 * 1000) },
    });

    assert.equal((await refresh(cookie)).status, 401);
    assert.equal((await me(rotated.body.data.accessToken)).status, 401);
    assert.equal((await refresh(getRefreshCookie(rotated))).status, 401);
  });

  it('does not extend a refresh token past the end of its session', async () => {
    const { user, cookie } = await loginSettledUser('EMPLOYEE');
    const expiresAt = new Date(Date.now() + 60 * 1000);
    const prisma = getRequiredPrisma();
    await prisma.userSession.updateMany({ where: { userId: user.id }, data: { expiresAt } });

    const rotated = await refresh(cookie);
    const stored = await prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(getRefreshCookie(rotated).split('=')[1]) },
    });

    assert.equal(stored.expiresAt.getTime(), expiresAt.getTime());
  });

  it('makes a new user replace the temporary password before anything else', async () => {
    const email = `session.${Date.now()}.new@teamcentro.local`;
    const created = await request(app)
      .post('/api/v1/users')
      .set(authHeader(admin.accessToken))
      .send({
        email,
        password: TEMPORARY_PASSWORD,
        firstName: 'New',
        lastName: 'Joiner',
        roleId: roleIds.HR,
      });
    createdUserIds.push(created.body.data.id);
    assert.equal(created.body.data.mustChangePassword, true);

    const firstLogin = await login(app, email, TEMPORARY_PASSWORD);
    const { accessToken } = firstLogin.body.data;
    assert.equal(firstLogin.body.data.user.mustChangePassword, true);
    assert.equal((await me(accessToken)).status, 200);

    const blocked = await request(app).get('/api/v1/roles').set(authHeader(accessToken));
    assert.equal(blocked.status, 403);
    assert.equal(blocked.body.code, 'PASSWORD_CHANGE_REQUIRED');

    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set(authHeader(accessToken))
      .send({ currentPassword: TEMPORARY_PASSWORD, newPassword: PASSWORD });
    assert.equal(changed.status, 200);
    assert.equal((await me(accessToken)).status, 401);

    const secondLogin = await login(app, email, PASSWORD);
    assert.equal(secondLogin.body.data.user.mustChangePassword, false);
    const allowed = await request(app)
      .get('/api/v1/roles')
      .set(authHeader(secondLogin.body.data.accessToken));
    assert.equal(allowed.status, 200);
  });

  it('refuses an expired temporary password', async () => {
    const user = await createSettledUser('EMPLOYEE', {
      mustChangePassword: true,
      temporaryPasswordExpiresAt: new Date(Date.now() - 1000),
    });

    const response = await login(app, user.email, PASSWORD);

    assert.equal(response.status, 403);
    assert.equal(response.body.code, 'TEMPORARY_PASSWORD_EXPIRED');
  });

  it('ends every session when the password is changed', async () => {
    const first = await loginSettledUser('EMPLOYEE');
    const second = await login(app, first.user.email, PASSWORD);

    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set(authHeader(first.accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'Replaced@123' });

    assert.equal(changed.status, 200);
    assert.equal((await me(first.accessToken)).status, 401);
    assert.equal((await me(second.body.data.accessToken)).status, 401);
    assert.equal((await login(app, first.user.email, PASSWORD)).status, 401);
    assert.equal((await login(app, first.user.email, 'Replaced@123')).status, 200);
  });

  it('reports a wrong current password on its field and locks after repeated guesses', async () => {
    const { user, accessToken } = await loginSettledUser('EMPLOYEE');
    const guess = () =>
      request(app)
        .post('/api/v1/auth/change-password')
        .set(authHeader(accessToken))
        .send({ currentPassword: 'Wrong@12345', newPassword: 'Replaced@123' });

    const responses = await Promise.all([guess(), guess(), guess(), guess(), guess()]);

    responses.forEach((response) => {
      assert.equal(response.status, 422);
      assert.deepEqual(response.body.details.fieldErrors, {
        currentPassword: ['Current password is incorrect'],
      });
    });
    assert.equal((await login(app, user.email, PASSWORD)).status, 403);
  });

  it('lets an admin reset a password, ending sessions and unlocking the account', async () => {
    const { user, accessToken } = await loginSettledUser('EMPLOYEE');
    await getRequiredPrisma().user.update({
      where: { id: user.id },
      data: { lockedUntil: new Date(Date.now() + 60 * 1000) },
    });

    const reset = await request(app)
      .post(`/api/v1/users/${user.id}/reset-password`)
      .set(authHeader(admin.accessToken))
      .send({ temporaryPassword: TEMPORARY_PASSWORD });

    assert.equal(reset.status, 200);
    assert.equal(reset.body.data.mustChangePassword, true);
    assert.equal(JSON.stringify(reset.body).includes(TEMPORARY_PASSWORD), false);
    assert.equal((await me(accessToken)).status, 401);
    assert.equal((await login(app, user.email, PASSWORD)).status, 401);
    assert.equal((await login(app, user.email, TEMPORARY_PASSWORD)).status, 200);
  });

  it('rejects invalid password resets', async () => {
    const reset = (id, temporaryPassword) =>
      request(app)
        .post(`/api/v1/users/${id}/reset-password`)
        .set(authHeader(admin.accessToken))
        .send({ temporaryPassword });
    const inactive = await createSettledUser('EMPLOYEE', { isActive: false });

    const weak = await reset(inactive.id, 'weak');
    assert.equal(weak.status, 422);
    assert.deepEqual(Object.keys(weak.body.details.fieldErrors), ['temporaryPassword']);

    assert.equal((await reset(admin.user.id, TEMPORARY_PASSWORD)).status, 403);
    assert.equal((await reset(inactive.id, TEMPORARY_PASSWORD)).status, 409);
    assert.equal(
      (await reset('11111111-1111-4111-8111-111111111111', TEMPORARY_PASSWORD)).status,
      404
    );
  });

  it('keeps old sessions ended after a user is deactivated and activated again', async () => {
    const { user, accessToken } = await loginSettledUser('EMPLOYEE');
    const setActive = (isActive) =>
      request(app)
        .patch(`/api/v1/users/${user.id}`)
        .set(authHeader(admin.accessToken))
        .send({ isActive });

    assert.equal((await setActive(false)).status, 200);
    assert.equal((await setActive(true)).status, 200);

    assert.equal((await me(accessToken)).status, 401);
    assert.equal((await login(app, user.email, PASSWORD)).status, 200);
  });

  // Uses stubs so a regression can never demote the real admin of the database.
  it('does not change the role of the last active admin', async (t) => {
    const lastAdmin = { id: 'a', roleId: 'admin', isActive: true, role: { code: 'ADMIN' } };
    t.after(() => mock.restoreAll());
    mock.method(usersModel, 'findById', async () => lastAdmin);
    mock.method(usersModel, 'countActiveAdmins', async () => 1);
    mock.method(rolesModel, 'findById', async () => ({ id: 'hr', isActive: true }));
    const update = mock.method(usersModel, 'updateAccount', async () => lastAdmin);

    await assert.rejects(usersService.updateUser('a', { roleId: 'hr' }, { id: 'a' }), {
      statusCode: 403,
    });
    assert.equal(update.mock.callCount(), 0);
  });

  it('limits failed logins per IP without counting successful ones', async (t) => {
    const configuredMax = env.rateLimit.authMax;
    t.after(() => {
      env.rateLimit.authMax = configuredMax;
    });
    env.rateLimit.authMax = 2;
    const limitedApp = createApp();
    const user = await createSettledUser('EMPLOYEE');
    const unknown = 'nobody@teamcentro.local';

    for (let attempt = 0; attempt < 3; attempt += 1) {
      assert.equal((await login(limitedApp, user.email, PASSWORD)).status, 200);
    }

    assert.equal((await login(limitedApp, unknown, PASSWORD)).status, 401);
    assert.equal((await login(limitedApp, unknown, PASSWORD)).status, 401);
    assert.equal((await login(limitedApp, unknown, PASSWORD)).status, 429);
  });

  it('accepts a login when the user agent is longer than the column', async () => {
    const user = await createSettledUser('EMPLOYEE');
    const response = await request(app)
      .post('/api/v1/auth/login')
      .set('User-Agent', 'x'.repeat(600))
      .send({ companyCode: 'TEAMCENTRO', email: user.email, password: PASSWORD });

    assert.equal(response.status, 200);
  });

  it('purges only sessions that ended before the retention period', async () => {
    const user = await createSettledUser('EMPLOYEE');
    const prisma = getRequiredPrisma();
    const day = 24 * 60 * 60 * 1000;
    const create = (expiresInDays, revokedDaysAgo) =>
      prisma.userSession.create({
        data: {
          userId: user.id,
          expiresAt: new Date(Date.now() + expiresInDays * day),
          revokedAt: revokedDaysAgo ? new Date(Date.now() - revokedDaysAgo * day) : null,
        },
      });
    await create(-31);
    await create(5, 31);
    const kept = [await create(5), await create(-1), await create(5, 1)];

    await purgeEndedSessions();

    const remaining = await prisma.userSession.findMany({ where: { userId: user.id } });
    assert.deepEqual(remaining.map(({ id }) => id).sort(), kept.map(({ id }) => id).sort());
  });

  it('requires a live session for Socket.IO connections', async (t) => {
    const server = http.createServer();
    const io = createSocketServer(server);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => io.close(resolve)));

    // Speaks the polling protocol directly: open, send CONNECT (40), read the answer.
    const connect = async (auth) => {
      const url = `http://127.0.0.1:${server.address().port}/socket.io/?EIO=4&transport=polling`;
      const opened = await (await fetch(url)).text();
      const { sid } = JSON.parse(opened.slice(1));
      await fetch(`${url}&sid=${sid}`, { method: 'POST', body: `40${JSON.stringify(auth)}` });
      return (await fetch(`${url}&sid=${sid}`)).text();
    };

    const { accessToken, cookie } = await loginSettledUser('EMPLOYEE');
    assert.match(await connect({}), /^44.*UNAUTHORIZED/);
    assert.match(await connect({ token: accessToken }), /^40/);

    await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    assert.match(await connect({ token: accessToken }), /^44.*UNAUTHORIZED/);
  });
});
