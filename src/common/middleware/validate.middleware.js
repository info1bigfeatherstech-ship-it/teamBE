const { ValidationError } = require('../errors/AppError');

function formatZodError(error) {
  if (typeof error.flatten === 'function') {
    return error.flatten();
  }

  return {
    formErrors: [],
    fieldErrors: error.issues?.reduce((acc, issue) => {
      const key = issue.path?.join('.') || 'request';
      acc[key] = acc[key] || [];
      acc[key].push(issue.message);
      return acc;
    }, {}),
  };
}

function validate(schema) {
  return function validateMiddleware(req, res, next) {
    if (!schema) {
      return next();
    }

    const result = schema.safeParse({
      body: req.body,
      params: req.params,
      query: req.query,
    });

    if (!result.success) {
      return next(new ValidationError('Validation failed', formatZodError(result.error)));
    }

    req.validated = result.data;
    req.body = result.data.body ?? req.body;
    req.params = result.data.params ?? req.params;
    req.query = result.data.query ?? req.query;
    return next();
  };
}

module.exports = validate;
