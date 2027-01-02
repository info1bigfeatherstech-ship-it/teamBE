const { Server } = require('socket.io');
const env = require('./env');
const logger = require('./logger');
const { getRedis } = require('./redis');
const { resolveAccessToken } = require('../common/security/session');
const { verifyAccessToken } = require('../common/security/token');
const { AppError, ForbiddenError } = require('../common/errors/AppError');
const { ERROR_CODES } = require('../common/errors/error-codes');
const { HTTP_STATUS } = require('../common/constants/http.constants');

/** Wraps adapter commands so a Redis outage is logged and never becomes an unhandled rejection. */
function guardCommands(client, commands) {
  for (const command of commands) {
    const original = client[command].bind(client);
    client[command] = (...args) =>
      Promise.resolve(original(...args)).catch((error) => {
        logger.warn(`Socket.IO Redis ${command} failed  ${error.message}`);
        return 0;
      });
  }
  return client;
}

function attachRedisAdapter(io, hub) {
  const redis = getRedis();
  if (!redis) return [];
  const clients = [];
  try {
    const { createAdapter } = require('@socket.io/redis-adapter');
    for (let i = 0; i < 2; i += 1) {
      const client = redis.duplicate({
        lazyConnect: false,
        maxRetriesPerRequest: 1,
        retryStrategy: (times) => Math.min(times * 500, 5000),
      });
      client.on('error', (error) => logger.warn(`Socket.IO Redis error  ${error.message}`));
      clients.push(client);
    }
    const [pub, sub] = clients;
    guardCommands(pub, ['publish']);
    guardCommands(sub, ['subscribe', 'psubscribe', 'unsubscribe', 'punsubscribe']);
    io.adapter(createAdapter(pub, sub, { key: `${env.redis.keyPrefix || ''}socket.io` }));
    hub.clustered = true;
    logger.info('Socket.IO Redis adapter enabled');
    return clients;
  } catch (error) {
    logger.warn(`Socket.IO Redis adapter unavailable  ${error.message}`);
    clients.forEach((client) => client.disconnect());
    return [];
  }
}

function createSocketServer(httpServer, options = {}) {
  // Required lazily because src/config/index.js loads this file.
  const realtime = require('../modules/realtime/services/realtime.service');
  const { MAX_PAYLOAD_BYTES } = require('../modules/realtime/constants/realtime.constants');
  require('../modules/realtime/services/realtime-events.service').registerRealtimeEvents();

  const io = new Server(httpServer, {
    cors: {
      origin: env.corsOrigin.split(',').map((origin) => origin.trim()),
      credentials: true,
    },
    pingInterval: 25000,
    pingTimeout: 20000,
    maxHttpBufferSize: MAX_PAYLOAD_BYTES,
  });

  const hub = realtime.attach(io, options);
  const redisClients = attachRedisAdapter(io, hub);

  // Clients connect with io(url, { auth: { token: accessToken } }).
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      const user = await resolveAccessToken(token);
      if (user.roleCode === 'PLATFORM_ADMIN' || !user.companyId) {
        throw new ForbiddenError('Realtime updates are only available inside a company login');
      }
      if (!realtime.hasCapacity(hub, user)) {
        throw new AppError(
          'Too many realtime connections for this user',
          HTTP_STATUS.TOO_MANY_REQUESTS,
          null,
          ERROR_CODES.RATE_LIMITED
        );
      }
      socket.data.user = user;
      socket.data.expiresAt = verifyAccessToken(token).exp * 1000;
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

  // No client events are handled: rooms are assigned by the server only.
  io.on('connection', (socket) => {
    logger.debug(`Socket connected  ${socket.id}`);
    realtime.register(hub, socket, socket.data.expiresAt);

    socket.on('disconnect', (reason) => {
      logger.debug(`Socket disconnected  ${socket.id}  ${reason}`);
    });
  });

  const close = io.close.bind(io);
  let closing = null;
  io.close = (fn) => {
    if (!closing) {
      realtime.detach(hub);
      closing = close().finally(() => {
        redisClients.forEach((client) => client.disconnect());
      });
    }
    return fn ? closing.then(() => fn()) : closing;
  };

  return io;
}

module.exports = {
  createSocketServer,
};
