const { HTTP_STATUS } = require('../constants/http.constants');
const { ERROR_CODES } = require('./error-codes');

function defaultCodeForStatus(statusCode) {
  if (statusCode === HTTP_STATUS.NOT_FOUND) return ERROR_CODES.NOT_FOUND;
  if (statusCode === HTTP_STATUS.CONFLICT) return ERROR_CODES.CONFLICT;
  if (statusCode === HTTP_STATUS.UNPROCESSABLE_ENTITY) return ERROR_CODES.VALIDATION_ERROR;
  if (statusCode === HTTP_STATUS.UNAUTHORIZED) return ERROR_CODES.UNAUTHORIZED;
  if (statusCode === HTTP_STATUS.FORBIDDEN) return ERROR_CODES.FORBIDDEN;
  if (statusCode === HTTP_STATUS.TOO_MANY_REQUESTS) return ERROR_CODES.RATE_LIMITED;
  return ERROR_CODES.INTERNAL_ERROR;
}

class AppError extends Error {
  constructor(
    message,
    statusCode = HTTP_STATUS.INTERNAL_SERVER_ERROR,
    details = null,
    code = defaultCodeForStatus(statusCode)
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.details = details;
    this.code = code;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

class NotFoundError extends AppError {
  constructor(message = 'Resource not found', details = null) {
    super(message, HTTP_STATUS.NOT_FOUND, details, ERROR_CODES.NOT_FOUND);
    this.name = 'NotFoundError';
  }
}

class ConflictError extends AppError {
  constructor(message = 'Resource already exists', details = null) {
    super(message, HTTP_STATUS.CONFLICT, details, ERROR_CODES.CONFLICT);
    this.name = 'ConflictError';
  }
}

class ValidationError extends AppError {
  constructor(message = 'Validation failed', details = null) {
    super(message, HTTP_STATUS.UNPROCESSABLE_ENTITY, details, ERROR_CODES.VALIDATION_ERROR);
    this.name = 'ValidationError';
  }
}

class ForbiddenError extends AppError {
  constructor(message = 'Forbidden', details = null) {
    super(message, HTTP_STATUS.FORBIDDEN, details, ERROR_CODES.FORBIDDEN);
    this.name = 'ForbiddenError';
  }
}

class UnauthorizedError extends AppError {
  constructor(message = 'Authentication required', details = null) {
    super(message, HTTP_STATUS.UNAUTHORIZED, details, ERROR_CODES.UNAUTHORIZED);
    this.name = 'UnauthorizedError';
  }
}

module.exports = AppError;
module.exports.AppError = AppError;
module.exports.NotFoundError = NotFoundError;
module.exports.ConflictError = ConflictError;
module.exports.ValidationError = ValidationError;
module.exports.ForbiddenError = ForbiddenError;
module.exports.UnauthorizedError = UnauthorizedError;
