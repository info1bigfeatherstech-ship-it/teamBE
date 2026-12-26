const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const env = require('./env');
const AppError = require('../common/errors/AppError');
const { HTTP_STATUS } = require('../common/constants/http.constants');

const uploadRoot = path.join(process.cwd(), env.upload.dir);

const ALLOWED_MIME_TYPES = {
  avatar: ['image/jpeg', 'image/png', 'image/webp'],
  document: [
    'application/pdf',
    'image/jpeg',
    'image/png',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  ],
  spreadsheet: [
    'text/csv',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ],
};

function ensureUploadDir(folder) {
  const destination = path.join(uploadRoot, folder);
  fs.mkdirSync(destination, { recursive: true });
  return destination;
}

function createStorage(folder) {
  return multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, ensureUploadDir(folder));
    },
    filename: (req, file, cb) => {
      const extension = path.extname(file.originalname).toLowerCase();
      cb(null, `${Date.now()}-${crypto.randomUUID()}${extension}`);
    },
  });
}

function createFileFilter(allowedMimeTypes) {
  return function fileFilter(req, file, cb) {
    if (!allowedMimeTypes.includes(file.mimetype)) {
      return cb(new AppError(`Unsupported file type: ${file.mimetype}`, HTTP_STATUS.BAD_REQUEST));
    }

    return cb(null, true);
  };
}

function createUploader({ folder = 'temp', allowedMimeTypes = ALLOWED_MIME_TYPES.document } = {}) {
  return multer({
    storage: createStorage(folder),
    fileFilter: createFileFilter(allowedMimeTypes),
    limits: {
      fileSize: env.upload.maxFileSizeMb * 1024 * 1024,
      files: env.upload.maxFiles,
    },
  });
}

ensureUploadDir('avatars');
ensureUploadDir('documents');
ensureUploadDir('temp');

module.exports = {
  ALLOWED_MIME_TYPES,
  createUploader,
  uploadRoot,
};
