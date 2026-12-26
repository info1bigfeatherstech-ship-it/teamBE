const AppError = require('../errors/AppError');
const { HTTP_STATUS } = require('../constants/http.constants');

function notFoundMiddleware(req, res, next) {
  next(new AppError(`Route not found: ${req.method} ${req.originalUrl}`, HTTP_STATUS.NOT_FOUND));
}

module.exports = notFoundMiddleware;
