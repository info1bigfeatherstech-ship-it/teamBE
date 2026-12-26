const { UnauthorizedError, ForbiddenError } = require('../errors/AppError');
const { verifyAccessToken } = require('../security/token');
const { getRequiredPrisma } = require('../../config/database');

async function authenticate(req, res, next) {
  try {
    const header = req.headers.authorization;

    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedError('Authentication required');
    }

    const token = header.slice(7).trim();

    if (!token) {
      throw new UnauthorizedError('Authentication required');
    }

    const payload = verifyAccessToken(token);
    const prisma = getRequiredPrisma();
    const user = await prisma.user.findUnique({
      where: { id: payload.sub },
      include: { role: true },
    });

    if (!user || !user.isActive) {
      throw new UnauthorizedError('Invalid or inactive account');
    }

    if (!user.role?.isActive) {
      throw new ForbiddenError('Assigned role is inactive');
    }

    req.user = {
      id: user.id,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      roleId: user.roleId,
      roleCode: user.role.code,
    };

    return next();
  } catch (error) {
    return next(error);
  }
}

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
  authorize,
};
