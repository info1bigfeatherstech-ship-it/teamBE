const env = require('./env');
const corsOptions = require('./cors');
const logger = require('./logger');
const database = require('./database');
const redis = require('./redis');
const helmetMiddleware = require('./helmet');
const morganMiddleware = require('./morgan');
const multerConfig = require('./multer');
const rateLimit = require('./rate-limit');
const socket = require('./socket');

module.exports = {
  env,
  corsOptions,
  logger,
  database,
  redis,
  helmetMiddleware,
  morganMiddleware,
  multerConfig,
  rateLimit,
  socket,
};
