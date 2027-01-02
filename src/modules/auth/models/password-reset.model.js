const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { revokeUserSessions } = require('../../../common/security/session');

const HOUR_MS = 60 * 60 * 1000;
const userInclude = { role: true, company: true };

/** Mirrors the accounts that are allowed to sign in. */
function canResetPassword(user) {
  if (!user?.isActive || !user.role?.isActive) {
    return false;
  }
  const isPlatformAdmin = user.role.code === 'PLATFORM_ADMIN';
  return user.companyId ? !isPlatformAdmin && Boolean(user.company?.isActive) : isPlatformAdmin;
}

function isTokenUsable(token, user, now = new Date()) {
  return (
    Boolean(token) &&
    !token.usedAt &&
    token.expiresAt > now &&
    canResetPassword(user) &&
    // Any later password change, including one by an admin, voids older links.
    token.createdAt > user.passwordChangedAt
  );
}

/** Serializes issuing and consuming tokens per user. Always taken before token rows. */
async function lockUser(tx, userId) {
  const rows = await tx.$queryRaw`SELECT id FROM users WHERE id = ${userId}::uuid FOR NO KEY UPDATE`;
  if (rows.length === 0) {
    return null;
  }
  return tx.user.findUnique({ where: { id: userId }, include: userInclude });
}

function invalidateTokens(tx, userId, now) {
  return tx.passwordResetToken.updateMany({
    where: { userId, usedAt: null },
    data: { usedAt: now },
  });
}

class PasswordResetModel {
  get db() {
    return getRequiredPrisma();
  }

  isTokenUsable(token) {
    return isTokenUsable(token, token?.user);
  }

  async findTokenByHash(tokenHash) {
    try {
      return await this.db.passwordResetToken.findUnique({
        where: { tokenHash },
        include: { user: { include: userInclude } },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to fetch password reset token');
    }
  }

  /**
   * Replaces the user's active token. Returns { user, token } or { skipped }.
   * Old rows stay in the table because the per-account limits count them.
   */
  async issueToken({ userId, email, tokenHash, createdByIp, expiresInMs, cooldownMs, maxPerHour }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const user = await lockUser(tx, userId);
        if (!canResetPassword(user) || user.email !== email) {
          return { skipped: 'ineligible' };
        }

        const now = new Date();
        const windowMs = Math.max(HOUR_MS, cooldownMs);
        const recent = await tx.passwordResetToken.findMany({
          where: { userId, createdAt: { gt: new Date(now.getTime() - windowMs) } },
          orderBy: { createdAt: 'desc' },
          select: { createdAt: true },
        });

        if (cooldownMs > 0 && recent[0] && now - recent[0].createdAt < cooldownMs) {
          return { skipped: 'cooldown' };
        }
        if (recent.filter((row) => now - row.createdAt < HOUR_MS).length >= maxPerHour) {
          return { skipped: 'hourly_limit' };
        }

        await invalidateTokens(tx, userId, now);
        const token = await tx.passwordResetToken.create({
          data: {
            userId,
            tokenHash,
            createdByIp,
            // Strictly after the last password change, even within the same millisecond.
            createdAt: new Date(Math.max(now.getTime(), user.passwordChangedAt.getTime() + 1)),
            expiresAt: new Date(now.getTime() + expiresInMs),
          },
        });
        return { user, token };
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to create password reset token');
    }
  }

  async invalidateToken(id) {
    try {
      await this.db.passwordResetToken.updateMany({
        where: { id, usedAt: null },
        data: { usedAt: new Date() },
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to invalidate password reset token');
    }
  }

  /** Consumes the token and sets the password together. Returns null if the token is no longer usable. */
  async consumeToken({ tokenId, userId, passwordHash, reason }) {
    try {
      return await this.db.$transaction(async (tx) => {
        const user = await lockUser(tx, userId);
        const token = await tx.passwordResetToken.findUnique({ where: { id: tokenId } });
        const now = new Date();

        if (!isTokenUsable(token, user, now)) {
          return null;
        }

        const claimed = await tx.passwordResetToken.updateMany({
          where: { id: tokenId, usedAt: null, expiresAt: { gt: now } },
          data: { usedAt: now },
        });
        if (claimed.count !== 1) {
          return null;
        }

        const changedAt = new Date(Math.max(now.getTime(), token.createdAt.getTime()));
        await tx.user.update({
          where: { id: userId },
          data: {
            passwordHash,
            passwordChangedAt: changedAt,
            mustChangePassword: false,
            temporaryPasswordExpiresAt: null,
            failedLoginAttempts: 0,
            lockedUntil: null,
          },
        });
        await invalidateTokens(tx, userId, now);
        await revokeUserSessions(tx, userId, reason);

        return { user, changedAt };
      });
    } catch (error) {
      throw mapPrismaError(error, 'Failed to reset password');
    }
  }
}

module.exports = new PasswordResetModel();
