const Redis = require('ioredis');
const env = require('./env');
const logger = require('./logger');

let redis = null;
let redisReady = false;

function createRedisClient() {
  const client = new Redis(env.redis.url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableReadyCheck: true,
    keyPrefix: env.redis.keyPrefix,
    retryStrategy(times) {
      if (times > 3) {
        return null;
      }
      return Math.min(times * 200, 1000);
    },
  });

  client.on('ready', () => {
    redisReady = true;
    logger.info('Redis connected');
  });
  client.on('end', () => {
    redisReady = false;
    logger.warn('Redis connection closed');
  });
  client.on('error', (error) => {
    redisReady = false;
    const log = env.redis.required ? logger.error.bind(logger) : logger.warn.bind(logger);
    log(`Redis error  ${error.message}`);
  });

  return client;
}

async function connectRedis() {
  if (!env.redis.enabled) {
    logger.warn('Redis is disabled by configuration.');
    return false;
  }

  redis = createRedisClient();

  try {
    await redis.connect();
    await redis.ping();
    redisReady = true;
    return true;
  } catch (error) {
    redisReady = false;
    logger.warn(`Redis connection failed  ${error.message}`);

    if (redis) {
      redis.disconnect();
      redis = null;
    }

    if (env.redis.required) {
      throw new Error(`Redis is required but unavailable: ${error.message}`);
    }

    logger.warn('Continuing without Redis. Rate limiting will use in-memory store.');
    return false;
  }
}

async function disconnectRedis() {
  if (!redis) {
    return;
  }

  try {
    await redis.quit();
  } catch (error) {
    logger.warn('Redis quit failed, forcing disconnect', { message: error.message });
    redis.disconnect();
  } finally {
    redis = null;
    redisReady = false;
  }
}

function getRedis() {
  return redisReady ? redis : null;
}

function isRedisReady() {
  return redisReady;
}

module.exports = {
  connectRedis,
  disconnectRedis,
  getRedis,
  isRedisReady,
};
