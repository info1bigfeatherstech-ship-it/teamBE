function success(res, { statusCode = 200, message = 'OK', data = null, meta = null } = {}) {
  const payload = {
    success: true,
    message,
    data,
  };

  if (meta) {
    payload.meta = meta;
  }

  return res.status(statusCode).json(payload);
}

function failure(res, { statusCode = 500, message = 'Internal server error', code = 'INTERNAL_ERROR', details = null } = {}) {
  const payload = {
    success: false,
    message,
    code,
  };

  if (details) {
    payload.details = details;
  }

  return res.status(statusCode).json(payload);
}

module.exports = {
  success,
  failure,
};
