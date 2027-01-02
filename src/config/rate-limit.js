const { rateLimit } = require('express-rate-limit');
const { RedisStore } = require('rate-limit-redis');
const env = require('./env');
const { getRedis } = require('./redis');
const { failure } = require('../common/utils/api-response');
const { HTTP_STATUS } = require('../common/constants/http.constants');
const { ERROR_CODES } = require('../common/errors/error-codes');

function createStore(prefix) {
  const redis = getRedis();

  if (!redis) {
    return undefined;
  }

  return new RedisStore({
    prefix,
    sendCommand: (command, ...args) => redis.call(command, ...args),
  });
}

function createLimiter({ windowMs, max, prefix, message, skipSuccessfulRequests = false }) {
  return rateLimit({
    windowMs,
    max,
    skipSuccessfulRequests,
    standardHeaders: true,
    legacyHeaders: false,
    store: createStore(prefix),
    skip: (req) => req.path === '/health' || req.path === '/ready',
    handler: (req, res) =>
      failure(res, {
        statusCode: HTTP_STATUS.TOO_MANY_REQUESTS,
        message,
        code: ERROR_CODES.RATE_LIMITED,
      }),
  });
}

function createGlobalRateLimiter() {
  return createLimiter({
    windowMs: env.rateLimit.windowMs,
    max: env.rateLimit.max,
    prefix: 'rl:global:',
    message: 'Too many requests. Please try again later.',
  });
}

function createAuthRateLimiter() {
  return createLimiter({
    windowMs: env.rateLimit.windowMs,
    max: env.rateLimit.authMax,
    prefix: 'rl:auth:',
    // A whole office shares one IP, so only failed attempts count towards the limit.
    skipSuccessfulRequests: true,
    message: 'Too many authentication attempts. Please try again later.',
  });
}

function createForgotPasswordRateLimiter() {
  return createLimiter({
    windowMs: env.rateLimit.windowMs,
    max: env.rateLimit.forgotPasswordMax,
    prefix: 'rl:forgot-password:',
    // Every valid request succeeds and may send an email, so all of them count.
    skipSuccessfulRequests: false,
    message: 'Too many password reset requests. Please try again later.',
  });
}

function createResetPasswordRateLimiter() {
  return createLimiter({
    windowMs: env.rateLimit.windowMs,
    max: env.rateLimit.resetPasswordMax,
    prefix: 'rl:reset-password:',
    message: 'Too many password reset attempts. Please try again later.',
  });
}

module.exports = {
  createGlobalRateLimiter,
  createAuthRateLimiter,
  createForgotPasswordRateLimiter,
  createResetPasswordRateLimiter,
};
