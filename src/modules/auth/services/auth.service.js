const crypto = require('crypto');
const authModel = require('../models/auth.model');
const authConstants = require('../constants/auth.constants');
const env = require('../../../config/env');
const logger = require('../../../config/logger');
const {
  comparePassword,
  hashPassword,
  simulatePasswordCheck,
} = require('../../../common/security/password');
const {
  hashToken,
  generateRefreshToken,
  signAccessToken,
  verifyAccessToken,
} = require('../../../common/security/token');
const { SESSION_END_REASONS, isSessionActive } = require('../../../common/security/session');
const {
  AppError,
  UnauthorizedError,
  ForbiddenError,
  ConflictError,
  ValidationError,
} = require('../../../common/errors/AppError');
const { ERROR_CODES } = require('../../../common/errors/error-codes');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');
const { runWithRlsBypass } = require('../../../common/tenant/context');

const MAX_USER_AGENT_LENGTH = 255;

function fieldError(field, message) {
  return new ValidationError(message, { formErrors: [], fieldErrors: { [field]: [message] } });
}

class AuthService {
  getCookieOptions() {
    return {
      httpOnly: true,
      secure: env.isProduction,
      sameSite: 'lax',
      signed: false,
      path: `${env.apiPrefix}${authConstants.ROUTE_PREFIX}`,
    };
  }

  buildRefreshToken(meta, sessionExpiresAt) {
    const refreshToken = generateRefreshToken();
    const slidingExpiry = Date.now() + env.jwt.refreshExpiresInMs;

    return {
      refreshToken,
      record: {
        id: crypto.randomUUID(),
        tokenHash: hashToken(refreshToken),
        // Refreshing extends a login only up to the session's fixed end.
        expiresAt: new Date(Math.min(slidingExpiry, sessionExpiresAt.getTime())),
        ...this.buildClientInfo(meta),
      },
    };
  }

  buildClientInfo(meta) {
    return {
      createdByIp: meta.ip || null,
      userAgent: meta.userAgent?.slice(0, MAX_USER_AGENT_LENGTH) || null,
    };
  }

  buildSessionPayload({ user, sessionId, refreshToken, refreshTokenExpiresAt }) {
    return {
      accessToken: signAccessToken(user, sessionId),
      refreshToken,
      refreshTokenExpiresAt,
      expiresIn: env.jwt.accessExpiresIn,
      user,
    };
  }

  assertNotLocked(user) {
    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ForbiddenError('Account is temporarily locked. Try again later.');
    }
  }

  async registerFailedAttempt(user) {
    const { locked } = await authModel.registerFailedAttempt(user.id, {
      maxAttempts: authConstants.MAX_FAILED_LOGIN_ATTEMPTS,
      lockedUntil: new Date(Date.now() + authConstants.LOCK_TIME_MINUTES * 60 * 1000),
    });

    if (locked) {
      logger.warn('Account locked after repeated wrong passwords', { userId: user.id });
    }
  }

  async login({ companyCode, email, password }, meta = {}) {
    return runWithRlsBypass(() => this.loginInBypass({ companyCode, email, password }, meta));
  }

  async loginInBypass({ companyCode, email, password }, meta = {}) {
    let user = null;

    if (companyCode) {
      const company = await authModel.findCompanyByCode(companyCode);
      if (!company) {
        await simulatePasswordCheck(password);
        throw new UnauthorizedError('Invalid email or password');
      }
      if (!company.isActive) {
        throw new ForbiddenError('Company is inactive');
      }
      user = await authModel.findCompanyUser(company.id, email);
    } else {
      user = await authModel.findPlatformUser(email);
    }

    if (!user) {
      await simulatePasswordCheck(password);
      throw new UnauthorizedError('Invalid email or password');
    }

    this.assertNotLocked(user);

    if (!(await comparePassword(password, user.passwordHash))) {
      await this.registerFailedAttempt(user);
      throw new UnauthorizedError('Invalid email or password');
    }

    if (!user.isActive) {
      throw new ForbiddenError('Account is inactive');
    }

    if (!user.role?.isActive) {
      throw new ForbiddenError('Assigned role is inactive');
    }

    if (
      user.mustChangePassword &&
      user.temporaryPasswordExpiresAt &&
      user.temporaryPasswordExpiresAt <= new Date()
    ) {
      throw new AppError(
        'Temporary password has expired. Ask an administrator to reset it.',
        HTTP_STATUS.FORBIDDEN,
        null,
        ERROR_CODES.TEMPORARY_PASSWORD_EXPIRED
      );
    }

    const expiresAt = new Date(Date.now() + env.auth.sessionMaxLifetimeMs);
    const { refreshToken, record } = this.buildRefreshToken(meta, expiresAt);
    const session = await authModel.openSession({
      userId: user.id,
      verifiedPasswordHash: user.passwordHash,
      session: { expiresAt, ...this.buildClientInfo(meta) },
      refreshToken: record,
    });

    if (!session) {
      throw new UnauthorizedError('Invalid email or password');
    }

    return this.buildSessionPayload({
      user: session.user,
      sessionId: session.id,
      refreshToken,
      refreshTokenExpiresAt: record.expiresAt,
    });
  }

  async refresh(currentToken, meta = {}) {
    return runWithRlsBypass(() => this.refreshInBypass(currentToken, meta));
  }

  async refreshInBypass(currentToken, meta = {}) {
    if (!currentToken) {
      throw new UnauthorizedError('Refresh token is required');
    }

    const stored = await authModel.findRefreshTokenByHash(hashToken(currentToken));

    if (!stored) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    const { session } = stored;

    if (!isSessionActive(session)) {
      throw new UnauthorizedError('Session has ended. Please login again.');
    }

    if (stored.revokedAt) {
      await this.handleRotatedToken(stored);
    }

    if (stored.expiresAt <= new Date()) {
      throw new UnauthorizedError('Refresh token expired');
    }

    const { user } = session;

    if (!user.isActive) {
      throw new ForbiddenError('Account is inactive');
    }

    if (!user.role?.isActive) {
      throw new ForbiddenError('Assigned role is inactive');
    }

    if (user.companyId && !user.company?.isActive) {
      throw new ForbiddenError('Company is inactive');
    }

    const { refreshToken, record } = this.buildRefreshToken(meta, session.expiresAt);
    const rotated = await authModel.rotateRefreshToken(stored.id, {
      ...record,
      userId: user.id,
      sessionId: session.id,
    });

    if (!rotated) {
      throw this.alreadyRotatedError();
    }

    return this.buildSessionPayload({
      user,
      sessionId: session.id,
      refreshToken,
      refreshTokenExpiresAt: record.expiresAt,
    });
  }

  /**
   * Two tabs refreshing together is normal, so a token reused within seconds is only
   * refused. Later reuse means the token was copied, and that login is ended.
   */
  async handleRotatedToken(stored) {
    const rotatedAgoMs = Date.now() - stored.revokedAt.getTime();

    if (rotatedAgoMs <= authConstants.REFRESH_REUSE_GRACE_MS) {
      throw this.alreadyRotatedError();
    }

    await authModel.revokeSession(stored.sessionId, SESSION_END_REASONS.TOKEN_REUSE);
    logger.warn('Refresh token reuse detected, session ended', {
      userId: stored.userId,
      sessionId: stored.sessionId,
    });
    throw new UnauthorizedError('Refresh token reuse detected. Please login again.');
  }

  alreadyRotatedError() {
    return new AppError(
      'Token was already refreshed by another request. Try again.',
      HTTP_STATUS.CONFLICT,
      null,
      ERROR_CODES.REFRESH_TOKEN_ROTATED
    );
  }

  /** Accepts either token so a client that lost one of them can still log out. */
  async logout({ refreshToken, accessToken }) {
    return runWithRlsBypass(() => this.logoutInBypass({ refreshToken, accessToken }));
  }

  async logoutInBypass({ refreshToken, accessToken }) {
    const sessionIds = new Set();

    if (refreshToken) {
      const stored = await authModel.findRefreshTokenByHash(hashToken(refreshToken));
      if (stored) {
        sessionIds.add(stored.sessionId);
      }
    }

    if (accessToken) {
      try {
        sessionIds.add(verifyAccessToken(accessToken).sid);
      } catch {
        // An expired or invalid access token cannot be used anyway.
      }
    }

    for (const sessionId of sessionIds) {
      await authModel.revokeSession(sessionId, SESSION_END_REASONS.LOGOUT);
    }
  }

  async getMe(userId) {
    const user = await authModel.findUserById(userId);

    if (!user || !user.isActive) {
      throw new UnauthorizedError('Invalid or inactive account');
    }

    if (user.companyId && !user.company?.isActive) {
      throw new ForbiddenError('Company is inactive');
    }

    return user;
  }

  async changePassword(userId, { currentPassword, newPassword }) {
    const user = await authModel.findUserById(userId);

    if (!user) {
      throw new UnauthorizedError('Invalid or inactive account');
    }

    this.assertNotLocked(user);

    if (!(await comparePassword(currentPassword, user.passwordHash))) {
      await this.registerFailedAttempt(user);
      // Not 401: clients treat that as an expired token and would retry the request.
      throw fieldError('currentPassword', 'Current password is incorrect');
    }

    const changed = await authModel.replacePassword(userId, {
      verifiedPasswordHash: user.passwordHash,
      passwordHash: await hashPassword(newPassword),
      reason: SESSION_END_REASONS.PASSWORD_CHANGED,
    });

    if (!changed) {
      throw new ConflictError('Password was changed by another request. Please login again.');
    }

    logger.info('Password changed', { userId });
  }
}

module.exports = new AuthService();
