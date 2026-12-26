const crypto = require('crypto');
const { APP_CONSTANTS } = require('../constants/app.constants');

function requestIdMiddleware(req, res, next) {
  const requestId = req.headers[APP_CONSTANTS.REQUEST_ID_HEADER] || crypto.randomUUID();
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);
  next();
}

module.exports = requestIdMiddleware;
