const env = require('../config/env');
const { isRedisReady } = require('../config/redis');
const database = require('../config/database');

async function getReadiness() {
  const checks = {
    app: true,
    database: false,
    redis: isRedisReady(),
  };

  if (database.prisma) {
    try {
      await database.prisma.$queryRaw`SELECT 1`;
      checks.database = true;
    } catch (error) {
      checks.database = false;
    }
  }

  const redisOk = env.redis.required ? checks.redis : true;
  const databaseOk = env.isProduction ? checks.database : true;
  const ready = checks.app && redisOk && databaseOk;

  return {
    ready,
    checks,
    environment: env.nodeEnv,
  };
}

module.exports = {
  getReadiness,
};
