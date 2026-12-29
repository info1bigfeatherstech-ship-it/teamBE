const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase } = require('../../src/config/database');
const { getRefreshSetCookie, getRefreshCookie } = require('../helpers/auth');

const app = createApp();
const adminEmail = process.env.ADMIN_EMAIL || 'admin@teamcentro.local';
const adminPassword = process.env.ADMIN_PASSWORD || 'Admin@12345';
const companyCode = process.env.COMPANY_CODE || 'TEAMCENTRO';
const platformEmail = process.env.PLATFORM_ADMIN_EMAIL || 'platform@teamcentro.local';
const platformPassword = process.env.PLATFORM_ADMIN_PASSWORD || 'Platform@12345';

describe('Auth API', () => {
  before(async () => {
    await connectDatabase();
  });

  after(async () => {
    await disconnectDatabase();
  });

  it('rejects invalid login payload', async () => {
    const response = await request(app).post('/api/v1/auth/login').send({
      email: 'not-an-email',
      password: '',
    });

    assert.equal(response.status, 422);
    assert.equal(response.body.code, 'VALIDATION_ERROR');
  });

  it('rejects wrong password', async () => {
    const response = await request(app).post('/api/v1/auth/login').send({
      companyCode,
      email: adminEmail,
      password: 'WrongPass1',
    });

    assert.equal(response.status, 401);
    assert.equal(response.body.code, 'UNAUTHORIZED');
  });

  it('logs in admin with access token in body and refresh token only in cookie', async () => {
    const response = await request(app).post('/api/v1/auth/login').send({
      companyCode,
      email: adminEmail,
      password: adminPassword,
    });

    assert.equal(response.status, 200);
    assert.ok(response.body.data.accessToken);
    assert.equal(response.body.data.refreshToken, undefined);
    assert.match(getRefreshSetCookie(response), /HttpOnly/i);
    assert.equal(response.body.data.user.email, adminEmail);
    assert.equal(response.body.data.user.role.code, 'ADMIN');
    assert.equal(response.body.data.user.company.code, companyCode);
    assert.equal(response.body.data.user.passwordHash, undefined);
  });

  it('rejects a company login that omits the company code', async () => {
    const response = await request(app).post('/api/v1/auth/login').send({
      email: adminEmail,
      password: adminPassword,
    });

    assert.equal(response.status, 401);
  });

  it('logs in the platform admin without a company code', async () => {
    const response = await request(app).post('/api/v1/auth/login').send({
      email: platformEmail,
      password: platformPassword,
    });

    assert.equal(response.status, 200);
    assert.equal(response.body.data.user.role.code, 'PLATFORM_ADMIN');
    assert.equal(response.body.data.user.company, null);
  });

  it('returns current user for valid access token', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({
      companyCode,
      email: adminEmail,
      password: adminPassword,
    });

    const response = await request(app)
      .get('/api/v1/auth/me')
      .set({ Authorization: `Bearer ${login.body.data.accessToken}` });

    assert.equal(response.status, 200);
    assert.equal(response.body.data.email, adminEmail);
  });

  it('rotates the refresh token and refuses the old one', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({
      companyCode,
      email: adminEmail,
      password: adminPassword,
    });

    const loginCookie = getRefreshCookie(login);
    const refreshed = await request(app).post('/api/v1/auth/refresh').set('Cookie', loginCookie);

    assert.equal(refreshed.status, 200);
    assert.ok(refreshed.body.data.accessToken);
    assert.equal(refreshed.body.data.refreshToken, undefined);
    assert.ok(getRefreshCookie(refreshed));
    assert.notEqual(getRefreshCookie(refreshed), loginCookie);

    const reused = await request(app).post('/api/v1/auth/refresh').set('Cookie', loginCookie);

    assert.equal(reused.status, 409);
    assert.equal(reused.body.code, 'REFRESH_TOKEN_ROTATED');
  });

  it('ignores a refresh token sent in the body', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({
      companyCode,
      email: adminEmail,
      password: adminPassword,
    });

    const response = await request(app).post('/api/v1/auth/refresh').send({
      refreshToken: getRefreshCookie(login).split('=')[1],
    });

    assert.equal(response.status, 401);
  });

  it('revokes the refresh token on logout', async () => {
    const login = await request(app).post('/api/v1/auth/login').send({
      companyCode,
      email: adminEmail,
      password: adminPassword,
    });
    const cookie = getRefreshCookie(login);

    const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', cookie);
    assert.equal(logout.status, 200);

    const response = await request(app).post('/api/v1/auth/refresh').set('Cookie', cookie);
    assert.equal(response.status, 401);
  });
});
