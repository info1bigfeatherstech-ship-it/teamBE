const { Server } = require('socket.io');
const env = require('./env');
const logger = require('./logger');
const { resolveAccessToken } = require('../common/security/session');
const { ERROR_CODES } = require('../common/errors/error-codes');

function createSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.corsOrigin.split(',').map((origin) => origin.trim()),
      credentials: true,
    },
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  // Clients connect with io(url, { auth: { token: accessToken } }).
  io.use(async (socket, next) => {
    try {
      socket.data.user = await resolveAccessToken(socket.handshake.auth?.token);
      next();
    } catch (error) {
      const refusal = new Error(error.isOperational ? error.message : 'Authentication failed');
      refusal.data = { code: error.isOperational ? error.code : ERROR_CODES.INTERNAL_ERROR };

      if (!error.isOperational) {
        logger.error('Socket authentication failed', { reason: error.message, stack: error.stack });
      }

      next(refusal);
    }
  });

  io.on('connection', (socket) => {
    logger.debug(`Socket connected  ${socket.id}`);

    socket.on('disconnect', (reason) => {
      logger.debug(`Socket disconnected  ${socket.id}  ${reason}`);
    });
  });

  return io;
}

module.exports = {
  createSocketServer,
};
