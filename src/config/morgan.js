const morgan = require('morgan');
const logger = require('./logger');

morgan.token('status-padded', (req, res) => String(res.statusCode).padEnd(3, ' '));
morgan.token('method-padded', (req) => String(req.method || '').padEnd(6, ' '));

const morganMiddleware = morgan(':method-padded :url  :status-padded  :response-time ms', {
  skip: (req) => req.originalUrl === '/health' || req.originalUrl === '/ready',
  stream: {
    write: (message) => logger.http(message.trim().replace(/(\d+)\.\d+\s+ms/, '$1 ms')),
  },
});

module.exports = morganMiddleware;
