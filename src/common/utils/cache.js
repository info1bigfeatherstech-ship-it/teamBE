const { getRedis } = require('../../config/redis');
const logger = require('../../config/logger');

async function getCache(key) {
  const redis = getRedis();
  if (!redis) {
    return null;
  }

  try {
    const value = await redis.get(key);
    return value ? JSON.parse(value) : null;
  } catch (error) {
    logger.warn('Cache get failed', { key, message: error.message });
    return null;
  }
}

async function setCache(key, value, ttlSeconds = 60) {
  const redis = getRedis();
  if (!redis) {
    return false;
  }

  try {
    await redis.set(key, JSON.stringify(value), 'EX', ttlSeconds);
    return true;
  } catch (error) {
    logger.warn('Cache set failed', { key, message: error.message });
    return false;
  }
}

async function deleteCache(key) {
  const redis = getRedis();
  if (!redis) {
    return false;
  }

  try {
    await redis.del(key);
    return true;
  } catch (error) {
    logger.warn('Cache delete failed', { key, message: error.message });
    return false;
  }
}

module.exports = {
  getCache,
  setCache,
  deleteCache,
};
