const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { UnauthorizedError } = require('../errors/AppError');

const ACCESS_TOKEN_ALGORITHM = 'HS256';

function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function generateRefreshToken() {
  return crypto.randomBytes(64).toString('hex');
}

function signAccessToken(user, sessionId) {
  return jwt.sign(
    {
      sub: user.id,
      sid: sessionId,
      role: user.role.code,
      type: 'access',
    },
    env.jwt.accessSecret,
    { algorithm: ACCESS_TOKEN_ALGORITHM, expiresIn: env.jwt.accessExpiresIn }
  );
}

function verifyAccessToken(token) {
  try {
    const payload = jwt.verify(token, env.jwt.accessSecret, { algorithms: [ACCESS_TOKEN_ALGORITHM] });

    if (!payload?.sub || !payload.sid || payload.type !== 'access') {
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

module.exports = {
  hashToken,
  generateRefreshToken,
  signAccessToken,
  verifyAccessToken,
};
