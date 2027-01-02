process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';
process.env.RATE_LIMIT_FORGOT_PASSWORD_MAX = '1000';
process.env.RATE_LIMIT_RESET_PASSWORD_MAX = '1000';
process.env.APP_URL = 'https://app.example.test/';
process.env.PASSWORD_RESET_EXPIRES_IN = '30m';
process.env.PASSWORD_RESET_COOLDOWN = '60s';
process.env.PASSWORD_RESET_MAX_PER_HOUR = '3';
process.env.SMTP_HOST = '';
process.env.SMTP_USER = '';
process.env.SMTP_PASS = '';

const { before, after, beforeEach, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const createApp = require('../../src/app');
const env = require('../../src/config/env');
const logger = require('../../src/config/logger');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const mailer = require('../../src/common/mail/mailer');
const { hashToken } = require('../../src/common/security/token');
const { runWithTenantAsync } = require('../../src/common/tenant/context');
const service = require('../../src/modules/auth/services/password-reset.service');
const { purgeOldPasswordResetTokens } = require('../../src/jobs/maintenance/session-cleanup.job');
const { createCompanyFixture } = require('../helpers/company');
const { login, authHeader, getRefreshCookie } = require('../helpers/auth');

const app = createApp();
const PASSWORD = 'Fixture@12345';
const NEW_PASSWORD = 'Changed@67890';
const MINUTE = 60 * 1000;

let prisma;
let a;
let b;
let mail;
let template;
const platformUsers = [];

async function fixture() {
  const f = await createCompanyFixture(app);
  const company = await prisma.company.findUnique({ where: { id: f.companyId } });
  return { ...f, code: company.code };
}

function makeUser(f = a, extra = {}) {
  return prisma.user.create({
    data: {
      companyId: f.companyId,
      email: `reset.${crypto.randomUUID()}@example.local`,
      passwordHash: template.passwordHash,
      firstName: 'Reset',
      lastName: 'Tester',
      roleId: template.roleId,
      passwordChangedAt: new Date(Date.now() - 60 * MINUTE),
      ...extra,
    },
  });
}

const reload = (user) => prisma.user.findUnique({ where: { id: user.id } });
const tokensOf = (user) =>
  prisma.passwordResetToken.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });

async function forgot(body, target = app) {
  const response = await request(target).post('/api/v1/auth/forgot-password').send(body);
  await service.flush();
  return response;
}

async function reset(token, newPassword = NEW_PASSWORD, target = app) {
  const response = await request(target).post('/api/v1/auth/reset-password').send({ token, newPassword });
  await service.flush();
  return response;
}

function lastToken() {
  const message = mail.outbox.at(-1);
  assert.ok(message, 'expected a reset email');
  const match = /https:\/\/app\.example\.test\/reset-password\?token=([a-f0-9]{64})/.exec(message.text);
  assert.ok(match, message.text);
  return match[1];
}

async function issue(user, f = a) {
  const before = mail.outbox.length;
  const response = await forgot({ companyCode: f?.code, email: user.email });
  assert.equal(response.status, 200);
  assert.equal(mail.outbox.length, before + 1);
  return lastToken();
}

/** Moves a user's tokens into the past so the cooldown has passed. */
async function age(user, ms = 2 * MINUTE) {
  for (const row of await tokensOf(user)) {
    await prisma.passwordResetToken.update({
      where: { id: row.id },
      data: { createdAt: new Date(row.createdAt.getTime() - ms) },
    });
  }
}

function assertInvalid(response) {
  assert.equal(response.status, 400, JSON.stringify(response.body));
  assert.deepEqual(response.body, {
    success: false,
    message: 'This password reset link is invalid or has expired. Please request a new one.',
    code: 'INVALID_RESET_TOKEN',
  });
}

describe('Forgot password', () => {
  before(async () => {
    await connectDatabase();
    prisma = getRequiredPrisma();
    a = await fixture();
    b = await fixture();
    const admin = await prisma.user.findFirst({ where: { companyId: a.companyId } });
    const role = await prisma.role.findUnique({ where: { code: 'HR' } });
    template = { passwordHash: admin.passwordHash, roleId: role.id };
  });

  beforeEach(() => {
    mail = mailer.captureMail();
  });

  after(async () => {
    await service.flush();
    mail?.stop();
    await prisma.user.deleteMany({ where: { id: { in: platformUsers } } });
    await a?.destroy();
    await b?.destroy();
    await disconnectDatabase();
  });

  it('resets the password, clears lockout and temporary state, and notifies the user', async () => {
    const user = await makeUser(a, {
      firstName: '<b>Eve</b>',
      failedLoginAttempts: 3,
      lockedUntil: new Date(Date.now() + 10 * MINUTE),
      mustChangePassword: true,
      temporaryPasswordExpiresAt: new Date(Date.now() + 60 * MINUTE),
    });

    const response = await forgot({ companyCode: ` ${a.code.toLowerCase()} `, email: user.email.toUpperCase() });
    assert.equal(response.status, 200);
    assert.equal(response.headers['cache-control'], 'no-store');
    const token = lastToken();
    const [message] = mail.outbox;
    assert.equal(message.to, user.email);
    assert.ok(message.html.includes('&lt;b&gt;Eve&lt;/b&gt;'));
    assert.ok(!message.html.includes('<b>Eve'));

    const [stored] = await tokensOf(user);
    assert.equal(stored.tokenHash, hashToken(token));
    assert.equal(stored.expiresAt - stored.createdAt, 30 * MINUTE);

    assert.equal((await reset(token, 'weak')).status, 422);

    const done = await reset(token);
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.data, null);

    const updated = await reload(user);
    assert.equal(updated.failedLoginAttempts, 0);
    assert.equal(updated.lockedUntil, null);
    assert.equal(updated.mustChangePassword, false);
    assert.equal(updated.temporaryPasswordExpiresAt, null);
    assert.ok(updated.passwordChangedAt > user.passwordChangedAt);

    assert.equal(mail.outbox.length, 2);
    assert.match(mail.outbox[1].subject, /password was changed/);

    assertInvalid(await reset(token, 'Another@12345'));
    assert.equal((await login(app, user.email, PASSWORD, a.code)).status, 401);
    assert.equal((await login(app, user.email, NEW_PASSWORD, a.code)).status, 200);
  });

  it('revokes every session of the user', async () => {
    const user = await makeUser();
    const sessions = [await login(app, user.email, PASSWORD, a.code), await login(app, user.email, PASSWORD, a.code)];
    assert.equal((await reset(await issue(user))).status, 200);

    for (const session of sessions) {
      const me = await request(app).get('/api/v1/auth/me').set(authHeader(session.body.data.accessToken));
      assert.equal(me.status, 401);
      const refreshed = await request(app).post('/api/v1/auth/refresh').set('Cookie', getRefreshCookie(session));
      assert.equal(refreshed.status, 401);
    }
    const rows = await prisma.userSession.findMany({ where: { userId: user.id } });
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.revokedAt && row.revokedReason === 'PASSWORD_RESET'));
  });

  it('gives the same answer for unknown and inactive accounts and sends nothing', async () => {
    const user = await makeUser();
    const known = await forgot({ companyCode: a.code, email: user.email });
    mail.clear();

    const inactive = await makeUser(a, { isActive: false });
    const elsewhere = await makeUser(b);
    await prisma.company.update({ where: { id: b.companyId }, data: { isActive: false } });
    try {
      for (const body of [
        { companyCode: a.code, email: 'nobody@example.local' },
        { companyCode: 'NO_SUCH_COMPANY', email: user.email },
        { email: user.email },
        { companyCode: a.code, email: inactive.email },
        { companyCode: b.code, email: elsewhere.email },
      ]) {
        const response = await forgot(body);
        assert.equal(response.status, 200);
        assert.deepEqual(response.body, known.body);
      }
    } finally {
      await prisma.company.update({ where: { id: b.companyId }, data: { isActive: true } });
    }
    assert.equal(mail.outbox.length, 0);
    assert.equal((await tokensOf(inactive)).length + (await tokensOf(elsewhere)).length, 0);
  });

  it('validates input like login', async () => {
    assert.equal((await forgot({ companyCode: '1', email: 'x@example.local' })).status, 422);
    assert.equal((await forgot({ companyCode: a.code, email: 'nope' })).status, 422);
    assert.equal((await request(app).post('/api/v1/auth/reset-password').send({})).status, 422);
  });

  it('rejects unknown, malformed, and expired tokens alike', async () => {
    assertInvalid(await reset('garbage'));
    assertInvalid(await reset(crypto.randomBytes(32).toString('hex')));

    const user = await makeUser();
    const token = await issue(user);
    await prisma.passwordResetToken.updateMany({
      where: { userId: user.id },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    assertInvalid(await reset(token));
    assert.equal((await reload(user)).passwordHash, user.passwordHash);
  });

  it('rejects a token when the user or company was deactivated after it was issued', async () => {
    const user = await makeUser(b);
    const token = await issue(user, b);
    await prisma.company.update({ where: { id: b.companyId }, data: { isActive: false } });
    try {
      assertInvalid(await reset(token));
    } finally {
      await prisma.company.update({ where: { id: b.companyId }, data: { isActive: true } });
    }
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    assertInvalid(await reset(token));
    await prisma.user.update({ where: { id: user.id }, data: { isActive: true } });
    assertInvalid(await reset(token));
  });

  it('voids a token when the account email changes', async () => {
    const user = await makeUser();
    const token = await issue(user);
    const changed = await a.api('patch', `/users/${user.id}`).send({ email: `new.${user.email}` });
    assert.equal(changed.status, 200, JSON.stringify(changed.body));
    assertInvalid(await reset(token));
  });

  it('invalidates older tokens and enforces the cooldown and hourly cap', async () => {
    const user = await makeUser();
    const first = await issue(user);

    assert.equal((await forgot({ companyCode: a.code, email: user.email })).status, 200);
    assert.equal(mail.outbox.length, 1);

    await age(user);
    const second = await issue(user);
    assertInvalid(await reset(first));

    await age(user);
    const third = await issue(user);
    assertInvalid(await reset(second));

    await age(user);
    assert.equal((await forgot({ companyCode: a.code, email: user.email })).status, 200);
    assert.equal(mail.outbox.length, 3);
    assert.equal((await reset(third)).status, 200);
  });

  it('invalidates other outstanding tokens on reset', async () => {
    const user = await makeUser();
    const token = await issue(user);
    const other = crypto.randomBytes(32).toString('hex');
    await prisma.passwordResetToken.create({
      data: { userId: user.id, tokenHash: hashToken(other), expiresAt: new Date(Date.now() + MINUTE) },
    });
    assert.equal((await reset(token)).status, 200);
    assert.ok((await tokensOf(user)).every((row) => row.usedAt));
    assertInvalid(await reset(other));
  });

  it('voids tokens issued before a later password change', async () => {
    const user = await makeUser();
    const token = await issue(user);
    const session = await login(app, user.email, PASSWORD, a.code);
    const changed = await request(app)
      .post('/api/v1/auth/change-password')
      .set(authHeader(session.body.data.accessToken))
      .send({ currentPassword: PASSWORD, newPassword: 'Self@1234567' });
    assert.equal(changed.status, 200);
    assertInvalid(await reset(token));

    const other = await makeUser();
    const otherToken = await issue(other);
    const byAdmin = await a.api('post', `/users/${other.id}/reset-password`).send({ temporaryPassword: 'Temp@1234567' });
    assert.equal(byAdmin.status, 200, JSON.stringify(byAdmin.body));
    assertInvalid(await reset(otherToken));
  });

  it('lets only one of several concurrent resets succeed', async () => {
    const user = await makeUser();
    const token = await issue(user);
    const passwords = ['First@12345', 'Second@12345', 'Third@12345', 'Fourth@12345'];
    const results = await Promise.all(passwords.map((password) => reset(token, password)));
    assert.equal(results.filter((r) => r.status === 200).length, 1);
    results.filter((r) => r.status !== 200).forEach(assertInvalid);
    const winner = passwords[results.findIndex((r) => r.status === 200)];
    assert.equal((await login(app, user.email, winner, a.code)).status, 200);
  });

  it('issues one token for concurrent requests', async () => {
    const user = await makeUser();
    await Promise.all([1, 2, 3, 4].map(() => forgot({ companyCode: a.code, email: user.email })));
    assert.equal(mail.outbox.length, 1);
    assert.equal((await tokensOf(user)).length, 1);
  });

  it('keeps companies apart when they share an email', async () => {
    const userA = await makeUser(a);
    assert.equal((await forgot({ companyCode: b.code, email: userA.email })).status, 200);
    assert.equal(mail.outbox.length, 0);

    const userB = await makeUser(b, { email: userA.email });
    await login(app, userB.email, PASSWORD, b.code);
    const tokenB = await issue(userB, b);
    assert.match(mail.outbox[0].text, new RegExp(b.code));
    const tokenA = await issue(userA, a);

    assert.equal((await reset(tokenA)).status, 200);
    assert.equal((await reload(userB)).passwordHash, userB.passwordHash);
    assert.equal(await prisma.userSession.count({ where: { userId: userB.id, revokedAt: null } }), 1);
    assert.equal((await reset(tokenB)).status, 200);
  });

  it('supports platform admins without a company code', async () => {
    const role = await prisma.role.findUnique({ where: { code: 'PLATFORM_ADMIN' } });
    const user = await makeUser({ companyId: null }, { roleId: role.id });
    platformUsers.push(user.id);
    assert.equal((await reset(await issue(user, null))).status, 200);
  });

  it('hides tokens from tenant-scoped queries', async () => {
    const user = await makeUser();
    await issue(user);
    const visible = await runWithTenantAsync({ companyId: a.companyId }, () =>
      service.resetPassword({ token: lastToken(), newPassword: NEW_PASSWORD }).then(() => true)
    );
    assert.ok(visible);
    await service.flush();
    const rows = await runWithTenantAsync({ companyId: a.companyId }, () => tokensOf(user));
    assert.equal(rows.length, 0);
  });

  it('survives mail failures', async () => {
    const user = await makeUser();
    const fail = () => mailer.captureMail(() => { throw new Error('smtp down'); });
    fail();
    assert.equal((await forgot({ companyCode: a.code, email: user.email })).status, 200);
    assert.ok((await tokensOf(user))[0].usedAt);

    await age(user);
    mail = mailer.captureMail();
    const token = await issue(user);
    fail();
    assert.equal((await reset(token)).status, 200);
  });

  it('logs links only in development and issues nothing in production without SMTP', async (t) => {
    const saved = { isProduction: env.isProduction, isDevelopment: env.isDevelopment };
    const logs = [];
    for (const level of ['info', 'warn', 'error']) {
      t.mock.method(logger, level, (message, meta) => logs.push({ level, message, meta }));
    }
    mail.stop();
    const user = await makeUser();
    try {
      Object.assign(env, { isProduction: true, isDevelopment: false });
      assert.throws(() => mailer.captureMail());
      assert.equal((await forgot({ companyCode: a.code, email: user.email })).status, 200);
      assert.equal((await tokensOf(user)).length, 0);
      assert.ok(logs.some((log) => log.level === 'error' && /unavailable/.test(log.message)));
      assert.ok(!JSON.stringify(logs).includes('token='));

      Object.assign(env, { isProduction: false, isDevelopment: true });
      await forgot({ companyCode: a.code, email: user.email });
      assert.ok(logs.some((log) => /reset-password\?token=/.test(log.meta?.link || '')));
    } finally {
      Object.assign(env, saved);
    }
  });

  it('rate limits both endpoints without affecting login', async () => {
    const saved = { ...env.rateLimit };
    Object.assign(env.rateLimit, { forgotPasswordMax: 2, resetPasswordMax: 1 });
    let limited;
    try {
      limited = createApp();
    } finally {
      Object.assign(env.rateLimit, saved);
    }
    const body = { companyCode: a.code, email: 'nobody@example.local' };
    assert.equal((await forgot(body, limited)).status, 200);
    assert.equal((await forgot(body, limited)).status, 200);
    const blocked = await forgot(body, limited);
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'RATE_LIMITED');

    assertInvalid(await reset('garbage', NEW_PASSWORD, limited));
    assert.equal((await reset('garbage', NEW_PASSWORD, limited)).status, 429);
    assert.equal((await login(limited, 'nobody@example.local', PASSWORD, a.code)).status, 401);
  });

  it('purges old tokens and keeps recent or live ones', async () => {
    const user = await makeUser();
    const old = new Date(Date.now() - 10 * 24 * 60 * MINUTE);
    const add = (data) =>
      prisma.passwordResetToken.create({
        data: { userId: user.id, tokenHash: hashToken(crypto.randomUUID()), ...data },
      });
    await add({ createdAt: old, expiresAt: old });
    await add({ createdAt: old, expiresAt: new Date(Date.now() + MINUTE), usedAt: old });
    const live = await add({ createdAt: old, expiresAt: new Date(Date.now() + MINUTE) });
    const recent = await add({ expiresAt: new Date(Date.now() - 1000) });

    assert.ok((await purgeOldPasswordResetTokens()) >= 2);
    assert.deepEqual((await tokensOf(user)).map((row) => row.id), [live.id, recent.id]);
  });
});
