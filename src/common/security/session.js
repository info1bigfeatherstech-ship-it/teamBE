const { getRequiredPrisma } = require('../../config/database');
const { verifyAccessToken } = require('./token');
const { AppError, UnauthorizedError, ForbiddenError } = require('../errors/AppError');
const { ERROR_CODES } = require('../errors/error-codes');
const { HTTP_STATUS } = require('../constants/http.constants');
const { runWithRlsBypass } = require('../tenant/context');

const SESSION_END_REASONS = {
  LOGOUT: 'LOGOUT',
  TOKEN_REUSE: 'TOKEN_REUSE',
  PASSWORD_CHANGED: 'PASSWORD_CHANGED',
  PASSWORD_RESET: 'PASSWORD_RESET',
  USER_DEACTIVATED: 'USER_DEACTIVATED',
};

function isSessionActive(session) {
  return Boolean(session) && !session.revokedAt && session.expiresAt > new Date();
}

/**
 * Ends every active login of a user. Pass a transaction client so the sessions end
 * together with the change that caused it.
 */
function revokeUserSessions(db, userId, reason) {
  return db.userSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date(), revokedReason: reason },
  });
}

/**
 * Single entry point for trusting an access token, shared by HTTP and Socket.IO.
 * The session is read on every call so logout, password changes, and deactivation
 * apply immediately instead of when the token expires.
 */
async function resolveAccessToken(token, { allowPendingPasswordChange = false } = {}) {
  if (!token || typeof token !== 'string') {
    throw new UnauthorizedError('Authentication required');
  }

  const payload = verifyAccessToken(token);
  const session = await runWithRlsBypass(async () =>
    getRequiredPrisma().userSession.findUnique({
      where: { id: payload.sid },
      include: { user: { include: { role: true, company: true } } },
    })
  );

  if (!isSessionActive(session) || session.userId !== payload.sub) {
    throw new UnauthorizedError('Session has ended. Please login again.');
  }

  const { user } = session;

  if (!user.isActive) {
    throw new UnauthorizedError('Invalid or inactive account');
  }

  if (!user.role?.isActive) {
    throw new ForbiddenError('Assigned role is inactive');
  }

  if (user.companyId && !user.company?.isActive) {
    throw new ForbiddenError('Company is inactive');
  }

  if (user.role.code !== 'PLATFORM_ADMIN' && !user.companyId) {
    throw new ForbiddenError('This login is not linked to a company');
  }

  if (user.role.code === 'PLATFORM_ADMIN' && user.companyId) {
    throw new ForbiddenError('Platform admin login cannot belong to a company');
  }

  if (user.mustChangePassword && !allowPendingPasswordChange) {
    throw new AppError(
      'Change your temporary password to continue',
      HTTP_STATUS.FORBIDDEN,
      null,
      ERROR_CODES.PASSWORD_CHANGE_REQUIRED
    );
  }

  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    lastName: user.lastName,
    roleId: user.roleId,
    roleCode: user.role.code,
    sessionId: session.id,
    companyId: user.companyId || null,
    companyCode: user.company?.code || null,
    companyTimezone: user.company?.timezone || null,
  };
}

module.exports = {
  SESSION_END_REASONS,
  isSessionActive,
  revokeUserSessions,
  resolveAccessToken,
};
