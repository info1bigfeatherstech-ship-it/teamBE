const authModel = require('../models/auth.model');
const authConstants = require('../constants/auth.constants');
const env = require('../../../config/env');
const { comparePassword, hashPassword } = require('../../../common/security/password');
const {
  hashToken,
  generateRefreshToken,
  signAccessToken,
  getRefreshExpiryDate,
} = require('../../../common/security/token');
const {
  UnauthorizedError,
  ForbiddenError,
  ValidationError,
} = require('../../../common/errors/AppError');

class AuthService {
  getCookieOptions() {
    return {
      httpOnly: true,
      secure: env.isProduction,
      sameSite: 'lax',
      signed: false,
      path: '/api/v1/auth',
      expires: getRefreshExpiryDate(),
    };
  }

  async issueSession(user, meta = {}) {
    const accessToken = signAccessToken(user);
    const refreshToken = generateRefreshToken();

    await authModel.createRefreshToken({
      userId: user.id,
      tokenHash: hashToken(refreshToken),
      expiresAt: getRefreshExpiryDate(),
      createdByIp: meta.ip || null,
      userAgent: meta.userAgent || null,
    });

    return {
      accessToken,
      refreshToken,
      expiresIn: env.jwt.accessExpiresIn,
      user,
    };
  }

  async login({ email, password }, meta = {}) {
    const user = await authModel.findUserByEmail(email);

    if (!user) {
      throw new UnauthorizedError('Invalid email or password');
    }

    if (user.lockedUntil && user.lockedUntil > new Date()) {
      throw new ForbiddenError('Account is temporarily locked. Try again later.');
    }

    const passwordMatched = await comparePassword(password, user.passwordHash);

    if (!passwordMatched) {
      const attempts = user.failedLoginAttempts + 1;
      const lockData = {
        failedLoginAttempts: attempts,
      };

      if (attempts >= authConstants.MAX_FAILED_LOGIN_ATTEMPTS) {
        lockData.lockedUntil = new Date(Date.now() + authConstants.LOCK_TIME_MINUTES * 60 * 1000);
        lockData.failedLoginAttempts = 0;
      }

      await authModel.updateUser(user.id, lockData);
      throw new UnauthorizedError('Invalid email or password');
    }

    if (!user.isActive) {
      throw new ForbiddenError('Account is inactive');
    }

    if (!user.role?.isActive) {
      throw new ForbiddenError('Assigned role is inactive');
    }

    const updatedUser = await authModel.updateUser(user.id, {
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: new Date(),
    });

    return this.issueSession(updatedUser, meta);
  }

  async refresh(refreshToken, meta = {}) {
    if (!refreshToken) {
      throw new UnauthorizedError('Refresh token is required');
    }

    const stored = await authModel.findRefreshTokenByHash(hashToken(refreshToken));

    if (!stored) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    if (stored.revokedAt) {
      await authModel.revokeAllUserRefreshTokens(stored.userId);
      throw new UnauthorizedError('Refresh token reuse detected. Please login again.');
    }

    if (stored.expiresAt <= new Date()) {
      await authModel.updateRefreshToken(stored.id, { revokedAt: new Date() });
      throw new UnauthorizedError('Refresh token expired');
    }

    if (!stored.user?.isActive) {
      throw new ForbiddenError('Account is inactive');
    }

    const session = await this.issueSession(stored.user, meta);
    const newStored = await authModel.findRefreshTokenByHash(hashToken(session.refreshToken));

    await authModel.updateRefreshToken(stored.id, {
      revokedAt: new Date(),
      replacedByTokenId: newStored?.id || null,
    });

    return session;
  }

  async logout(refreshToken) {
    if (!refreshToken) {
      return;
    }

    const stored = await authModel.findRefreshTokenByHash(hashToken(refreshToken));

    if (stored && !stored.revokedAt) {
      await authModel.updateRefreshToken(stored.id, { revokedAt: new Date() });
    }
  }

  async getMe(userId) {
    const user = await authModel.findUserById(userId);

    if (!user || !user.isActive) {
      throw new UnauthorizedError('Invalid or inactive account');
    }

    return user;
  }

  async changePassword(userId, { currentPassword, newPassword }) {
    const user = await authModel.findUserById(userId);

    if (!user) {
      throw new UnauthorizedError('Invalid or inactive account');
    }

    const matched = await comparePassword(currentPassword, user.passwordHash);

    if (!matched) {
      throw new UnauthorizedError('Current password is incorrect');
    }

    if (currentPassword === newPassword) {
      throw new ValidationError('New password must be different from current password');
    }

    await authModel.updateUser(userId, {
      passwordHash: await hashPassword(newPassword),
      passwordChangedAt: new Date(),
    });

    await authModel.revokeAllUserRefreshTokens(userId);
  }
}

module.exports = new AuthService();
