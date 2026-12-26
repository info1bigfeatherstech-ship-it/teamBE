const http = require('http');
const createApp = require('./app');
const env = require('./config/env');
const logger = require('./config/logger');
const { connectDatabase, disconnectDatabase } = require('./config/database');
const { connectRedis, disconnectRedis } = require('./config/redis');
const { createSocketServer } = require('./config/socket');
const { registerJobs } = require('./jobs');

let httpServer = null;
let io = null;
let shuttingDown = false;

async function startServer() {
  await connectDatabase();
  await connectRedis();
  registerJobs();

  const app = createApp();
  httpServer = http.createServer(app);
  io = createSocketServer(httpServer);
  app.set('io', io);

  httpServer.keepAliveTimeout = 65000;
  httpServer.headersTimeout = 66000;
  httpServer.requestTimeout = 30000;

  await new Promise((resolve) => {
    httpServer.listen(env.port, () => {
      logger.info(`Server started  http://localhost:${env.port}  [${env.nodeEnv}]`);
      resolve();
    });
  });
}

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  logger.info(`Shutting down  (${signal})`);

  const forceTimer = setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, env.shutdownTimeoutMs);

  try {
    if (io) {
      await new Promise((resolve) => io.close(resolve));
    }

    if (httpServer) {
      await new Promise((resolve, reject) => {
        httpServer.close((error) => (error ? reject(error) : resolve()));
      });
    }

    await disconnectRedis();
    await disconnectDatabase();
    clearTimeout(forceTimer);
    process.exit(0);
  } catch (error) {
    logger.error('Error during shutdown', { message: error.message, stack: error.stack });
    clearTimeout(forceTimer);
    process.exit(1);
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled promise rejection', {
    message: reason instanceof Error ? reason.message : String(reason),
    stack: reason instanceof Error ? reason.stack : undefined,
  });
});

process.on('uncaughtException', (error) => {
  logger.error('Uncaught exception', { message: error.message, stack: error.stack });
  shutdown('uncaughtException');
});

startServer().catch((error) => {
  logger.error('Failed to start server', { message: error.message, stack: error.stack });
  process.exit(1);
});
