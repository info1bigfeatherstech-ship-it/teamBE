const { UnauthorizedError, ForbiddenError } = require('../errors/AppError');
const { resolveAccessToken } = require('../security/session');

function getBearerToken(req) {
  const header = req.headers.authorization;
  return header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
}

function createAuthenticate(options) {
  return async function authenticateMiddleware(req, res, next) {
    try {
      req.user = await resolveAccessToken(getBearerToken(req), options);
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

const authenticate = createAuthenticate();

// Only for the endpoints a user needs while still on a temporary password.
const authenticatePendingPasswordChange = createAuthenticate({ allowPendingPasswordChange: true });

function authorize(...allowedRoles) {
  return function authorizeMiddleware(req, res, next) {
    if (!req.user) {
      return next(new UnauthorizedError('Authentication required'));
    }

    if (allowedRoles.length > 0 && !allowedRoles.includes(req.user.roleCode)) {
      return next(new ForbiddenError('You do not have permission to perform this action'));
    }

    return next();
  };
}

module.exports = {
  authenticate,
  authenticatePendingPasswordChange,
  authorize,
  getBearerToken,
};
