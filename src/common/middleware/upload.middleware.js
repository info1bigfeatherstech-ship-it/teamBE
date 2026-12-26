const { createUploader, ALLOWED_MIME_TYPES } = require('../../config/multer');

const avatarUploader = createUploader({
  folder: 'avatars',
  allowedMimeTypes: ALLOWED_MIME_TYPES.avatar,
});

const documentUploader = createUploader({
  folder: 'documents',
  allowedMimeTypes: ALLOWED_MIME_TYPES.document,
});

const spreadsheetUploader = createUploader({
  folder: 'temp',
  allowedMimeTypes: ALLOWED_MIME_TYPES.spreadsheet,
});

module.exports = {
  avatarUploader,
  documentUploader,
  spreadsheetUploader,
};
