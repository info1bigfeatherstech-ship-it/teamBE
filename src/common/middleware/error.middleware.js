const multer = require('multer');
const logger = require('../../config/logger');
const env = require('../../config/env');
const { failure } = require('../utils/api-response');
const { HTTP_STATUS } = require('../constants/http.constants');
const { ERROR_CODES } = require('../errors/error-codes');
const { mapPrismaError } = require('../errors/prisma-error');

function errorMiddleware(err, req, res, next) {
  const mappedError = mapPrismaError(err);

  let statusCode = mappedError.statusCode || HTTP_STATUS.INTERNAL_SERVER_ERROR;
  let message = mappedError.message || 'Internal server error';
  let code = mappedError.code || ERROR_CODES.INTERNAL_ERROR;
  let details = mappedError.details || null;
  const isOperational = Boolean(mappedError.isOperational) || mappedError instanceof multer.MulterError;

  if (mappedError instanceof multer.MulterError) {
    statusCode = HTTP_STATUS.BAD_REQUEST;
    code = ERROR_CODES.FILE_UPLOAD_ERROR;
    message = mappedError.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file is too large' : mappedError.message;
  }

  if (mappedError.name === 'JsonWebTokenError' || mappedError.name === 'TokenExpiredError') {
    statusCode = HTTP_STATUS.UNAUTHORIZED;
    code = ERROR_CODES.UNAUTHORIZED;
    message = mappedError.name === 'TokenExpiredError' ? 'Access token expired' : 'Invalid access token';
  }

  if (mappedError.message && mappedError.message.startsWith('CORS blocked')) {
    statusCode = HTTP_STATUS.FORBIDDEN;
    code = ERROR_CODES.FORBIDDEN;
  }

  if (statusCode === HTTP_STATUS.NOT_FOUND) {
    code = ERROR_CODES.NOT_FOUND;
  }

  if (statusCode === HTTP_STATUS.UNPROCESSABLE_ENTITY) {
    code = mappedError.code || ERROR_CODES.VALIDATION_ERROR;
  }

  if (statusCode === HTTP_STATUS.CONFLICT) {
    code = mappedError.code || ERROR_CODES.CONFLICT;
  }

  const logLine = `${req.method} ${req.originalUrl}  ${statusCode}  ${message}`;

  if (statusCode >= 500) {
    logger.error(logLine, {
      requestId: req.requestId,
      stack: env.isProduction ? undefined : mappedError.stack,
    });
  } else {
    logger.warn(logLine, {
      requestId: req.requestId,
    });
  }

  // Validation and conflict details tell the client what to fix, so forms need them in production too.
  const exposeDetails =
    !env.isProduction ||
    mappedError.name === 'ValidationError' ||
    mappedError.name === 'ConflictError';

  return failure(res, {
    statusCode,
    message: isOperational || statusCode < 500 ? message : 'Internal server error',
    code,
    details: exposeDetails ? details : null,
  });
}

module.exports = errorMiddleware;
