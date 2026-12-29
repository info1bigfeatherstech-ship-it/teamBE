const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { revokeUserSessions } = require('../../../common/security/session');

const userInclude = { role: true, company: true };

class AuthModel {
  get db() {
    return getRequiredPrisma();
  }

  async findCompanyByCode(code) {
    try {
      return await this.db.company.findUnique({ where: { code } });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch company for login');
    }
  }

  async findCompanyUser(companyId, email) {
    try {
      return await this.db.user.findFirst({
        where: { companyId, email },
        include: userInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch user for login');
    }
  }

  async findPlatformUser(email) {
    try {
      return await this.db.user.findFirst({
        where: { companyId: null, email, role: { code: 'PLATFORM_ADMIN' } },
        include: userInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch platform user for login');
    }
  }

  async findUserById(id) {
    try {
      return await this.db.user.findUnique({
        where: { id },
        include: userInclude,
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch user');
    }
  }

  /**
   * Counts a wrong password and locks the account at the limit. The increment is done
   * by the database so parallel guesses cannot overwrite each other's count.
   */
  async registerFailedAttempt(userId, { maxAttempts, lockedUntil }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: userId },
          data: { failedLoginAttempts: { increment: 1 } },
          select: { failedLoginAttempts: true },
        });

        if (user.failedLoginAttempts < maxAttempts) {
          return { locked: false };
        }

        await tx.user.update({
          where: { id: userId },
          data: { failedLoginAttempts: 0, lockedUntil },
        });
        return { locked: true };
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to record login attempt');
    }
  }

  /**
   * Records the login and opens its session. Returns null when the password was changed
   * or the user was deactivated after the password had been checked.
   */
  async openSession({ userId, verifiedPasswordHash, session, refreshToken }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const claimed = await tx.user.updateMany({
          where: { id: userId, passwordHash: verifiedPasswordHash, isActive: true },
          data: { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
        });

        if (claimed.count !== 1) {
          return null;
        }

        return tx.userSession.create({
          data: {
            ...session,
            userId,
            refreshTokens: { create: { ...refreshToken, userId } },
          },
          include: { user: { include: userInclude } },
        });
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to create session');
    }
  }

  async findRefreshTokenByHash(tokenHash) {
    try {
      return await this.db.refreshToken.findUnique({
        where: { tokenHash },
        include: {
          session: { include: { user: { include: userInclude } } },
        },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch refresh token');
    }
  }

  /**
   * Swaps a refresh token for a new one. Returns false when another request already
   * rotated it, so one token can never produce two successors.
   */
  async rotateRefreshToken(currentTokenId, nextToken) {
    try {
      return await this.db.$transaction(async (tx) => {
        const claimed = await tx.refreshToken.updateMany({
          where: { id: currentTokenId, revokedAt: null },
          data: { revokedAt: new Date(), replacedByTokenId: nextToken.id },
        });

        if (claimed.count !== 1) {
          return false;
        }

        await tx.refreshToken.create({ data: nextToken });
        return true;
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to rotate refresh token');
    }
  }

  async revokeSession(sessionId, reason) {
    try {
      return await this.db.userSession.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date(), revokedReason: reason },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to end session');
    }
  }

  /**
   * Replaces the password and ends every session together. Returns false when the
   * password was changed by another request after it had been checked.
   */
  async replacePassword(userId, { verifiedPasswordHash, passwordHash, reason }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const updated = await tx.user.updateMany({
          where: { id: userId, passwordHash: verifiedPasswordHash },
          data: {
            passwordHash,
            passwordChangedAt: new Date(),
            mustChangePassword: false,
            temporaryPasswordExpiresAt: null,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        });

        if (updated.count !== 1) {
          return false;
        }

        await revokeUserSessions(tx, userId, reason);
        return true;
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to change password');
    }
  }
}

module.exports = new AuthModel();
