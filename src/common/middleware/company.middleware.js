const { ForbiddenError } = require('../errors/AppError');
const { requireCompanyId } = require('../tenant/context');

function requireCompany(req, res, next) {
  try {
    requireCompanyId();
    if (!req.user?.companyId) {
      throw new ForbiddenError('This action is only available inside a company login');
    }
    return next();
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  requireCompany,
};
