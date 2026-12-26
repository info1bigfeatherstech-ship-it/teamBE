const { ValidationError } = require('../errors/AppError');

/**
 * Issue paths start with the request section (body, params, query). That prefix is
 * dropped so clients can match errors to inputs by name; nested fields use dot
 * notation (address.city). Issues about a whole section go to formErrors.
 */
function formatZodError(error) {
  const formErrors = [];
  const fieldErrors = {};

  for (const issue of error.issues) {
    const field = issue.path.slice(1).join('.');

    if (!field) {
      formErrors.push(issue.message);
      continue;
    }

    fieldErrors[field] = fieldErrors[field] || [];
    fieldErrors[field].push(issue.message);
  }

  return { formErrors, fieldErrors };
}

// Used only when the schema does not define its own message for the issue.
function defaultIssueMessage(issue) {
  return issue.input === undefined ? 'This field is required' : undefined;
}

function validate(schema) {
  return function validateMiddleware(req, res, next) {
    if (!schema) {
      return next();
    }

    // Express 5 leaves req.body undefined when no body is sent; an empty object
    // makes missing required fields report individually.
    const result = schema.safeParse(
      {
        body: req.body ?? {},
        params: req.params,
        query: req.query,
      },
      { error: defaultIssueMessage },
    );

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
