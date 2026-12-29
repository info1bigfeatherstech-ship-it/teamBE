const { ConflictError, NotFoundError, AppError } = require('./AppError');
const { HTTP_STATUS } = require('../constants/http.constants');
const { ERROR_CODES } = require('./error-codes');

const PRISMA_ERROR_CODE_REGEX = /^P\d{4}$/;

function mapPrismaError(error, fallbackMessage = 'Database request failed') {
  if (!error || typeof error !== 'object') {
    return error;
  }

  if (error.code === 'P2002') {
    const target = Array.isArray(error.meta?.target) ? error.meta.target.join(', ') : 'field';
    return new ConflictError(`Duplicate value for ${target}`, { target: error.meta?.target || null });
  }

  if (error.code === 'P2025') {
    return new NotFoundError('Resource not found');
  }

  if (error.code === 'P2003' || error.code === '23503') {
    return new AppError('Related resource constraint failed', HTTP_STATUS.CONFLICT, null, ERROR_CODES.CONFLICT);
  }

  if (error.code === '42501' || /row-level security/i.test(error.message || '')) {
    return new AppError('You do not have permission to perform this action', HTTP_STATUS.FORBIDDEN, null, ERROR_CODES.FORBIDDEN);
  }

  if (typeof error.code === 'string' && PRISMA_ERROR_CODE_REGEX.test(error.code)) {
    return new AppError(fallbackMessage, HTTP_STATUS.INTERNAL_SERVER_ERROR, null, ERROR_CODES.INTERNAL_ERROR);
  }

  return error;
}

module.exports = {
  mapPrismaError,
};
