const path = require('path');
const multer = require('multer');
const { AppError, ForbiddenError } = require('../../../common/errors/AppError');
const { getTenant, runWithTenant } = require('../../../common/tenant/context');
const { uploadError } = require('../utils/import-errors');
const { IMPORT_MAX_FILE_BYTES, IMPORT_FORMATS, IMPORT_FILE_FIELD } = require('../constants/employee-import.constants');

const uploader = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: IMPORT_MAX_FILE_BYTES, files: 1, fields: 5, fieldSize: 1024, parts: 6 },
  // The declared MIME type varies between browsers, so the extension is checked here
  // and the content is checked by the parser.
  fileFilter(req, file, cb) {
    const extension = path.extname(file.originalname || '').slice(1).toLowerCase();
    if (!IMPORT_FORMATS.includes(extension)) {
      return cb(uploadError('Only .xlsx and .csv files are supported', 415));
    }
    return cb(null, true);
  },
}).single(IMPORT_FILE_FIELD);

function mapUploadError(error) {
  if (error instanceof AppError) {
    return error;
  }
  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return uploadError('Uploaded file is too large. The limit is 2 MB', 413);
    }
    if (error.code === 'LIMIT_FILE_COUNT' || error.code === 'LIMIT_UNEXPECTED_FILE') {
      return uploadError(`Upload exactly one file in the '${IMPORT_FILE_FIELD}' field`);
    }
    return uploadError(`Invalid upload: ${error.message}`);
  }
  return uploadError('Malformed multipart upload');
}

function uploadImportFile(req, res, next) {
  const tenant = getTenant();
  if (!tenant?.companyId) {
    return next(new ForbiddenError('Company context is required'));
  }
  // Multer calls back from stream events, which can run outside the tenant context.
  const resume = (error) => runWithTenant(tenant, () => next(error));

  if (!req.is('multipart/form-data')) {
    return resume(uploadError(`Send the file as multipart/form-data in the '${IMPORT_FILE_FIELD}' field`));
  }
  return uploader(req, res, (error) => {
    if (error) {
      return resume(mapUploadError(error));
    }
    if (!req.file) {
      return resume(uploadError(`A file is required in the '${IMPORT_FILE_FIELD}' field`));
    }
    if (req.file.size === 0) {
      return resume(uploadError('Uploaded file is empty'));
    }
    return resume();
  });
}

module.exports = { uploadImportFile };
