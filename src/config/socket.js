const { Server } = require('socket.io');
const env = require('./env');
const logger = require('./logger');

function createSocketServer(httpServer) {
  const io = new Server(httpServer, {
    cors: {
      origin: env.corsOrigin.split(',').map((origin) => origin.trim()),
      credentials: true,
    },
    pingInterval: 25000,
    pingTimeout: 20000,
  });

  io.use((socket, next) => {
    // JWT handshake will be enforced when the auth module is implemented.
    next();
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
