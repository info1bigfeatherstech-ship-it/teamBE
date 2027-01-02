const { AppError, ValidationError } = require('../../../common/errors/AppError');
const { ERROR_CODES } = require('../../../common/errors/error-codes');
const { HTTP_STATUS } = require('../../../common/constants/http.constants');

function uploadError(message, statusCode = HTTP_STATUS.BAD_REQUEST) {
  return new AppError(message, statusCode, null, ERROR_CODES.FILE_UPLOAD_ERROR);
}

/** A problem with the file as a whole, reported in the same shape as row errors. */
function fileError(message, { row = null, field = null } = {}) {
  return new ValidationError(message, {
    totalRows: 0,
    errorCount: 1,
    errors: [{ row, field, message }],
  });
}

module.exports = { uploadError, fileError };
