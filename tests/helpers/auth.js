const request = require('supertest');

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
  authHeader,
  getRefreshSetCookie,
  getRefreshCookie,
};
