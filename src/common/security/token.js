const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { UnauthorizedError } = require('../errors/AppError');

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateRefreshToken() {
  return crypto.randomBytes(64).toString('hex');
}

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      role: user.role.code,
      type: 'access',
    },
    env.jwt.accessSecret,
    { expiresIn: env.jwt.accessExpiresIn }
  );
}

function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, env.jwt.accessSecret);

    if (!payload?.sub || payload.type !== 'access') {
      throw new UnauthorizedError('Invalid access token');
    }

    return payload;
  } catch (error) {
    if (error instanceof UnauthorizedError) {
      throw error;
    }

    if (error.name === 'TokenExpiredError') {
      throw new UnauthorizedError('Access token expired');
    }

    throw new UnauthorizedError('Invalid access token');
  }
}

function getRefreshExpiryDate() {
  const expiresIn = env.jwt.refreshExpiresIn;
  const match = /^(\d+)([smhd])$/.exec(expiresIn);
  const now = Date.now();

  if (!match) {
    return new Date(now + 7 * 24 * 60 * 60 * 1000);
  }

  const value = Number(match[1]);
  const unit = match[2];
  const multipliers = { s: 1000, m: 60000, h: 3600000, d: 86400000 };

  return new Date(now + value * multipliers[unit]);
}

module.exports = {
  hashToken,
  generateRefreshToken,
  signAccessToken,
  verifyAccessToken,
  getRefreshExpiryDate,
};
