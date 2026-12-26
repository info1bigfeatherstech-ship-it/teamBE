const { PrismaPg } = require('@prisma/adapter-pg');
const env = require('./env');
const logger = require('./logger');

let prisma = null;
let prismaUnavailable = false;

function getPrismaClient() {
  if (prisma) {
    return prisma;
  }

  if (prismaUnavailable) {
    return null;
  }

  if (!env.databaseUrl) {
    prismaUnavailable = true;
    logger.warn('DATABASE_URL is not set. Database connection skipped.');
    return null;
  }

  try {
    const { PrismaClient } = require('../generated/prisma');
    const adapter = new PrismaPg({
      connectionString: env.databaseUrl,
    });

    prisma = new PrismaClient({
      adapter,
      log: env.isProduction ? ['error'] : ['error', 'warn'],
    });

    return prisma;
  } catch (error) {
    prismaUnavailable = true;
    logger.warn(`Prisma client is not generated yet. Run prisma generate.  ${error.message}`);
    return null;
  }
}

function getRequiredPrisma() {
  const client = getPrismaClient();

  if (!client) {
    const AppError = require('../common/errors/AppError');
    const { HTTP_STATUS } = require('../common/constants/http.constants');
    throw new AppError('Database is not available', HTTP_STATUS.SERVICE_UNAVAILABLE);
  }

  return client;
}

async function connectDatabase() {
  const client = getPrismaClient();

  if (!client) {
    logger.warn('Database connection skipped.');
    return false;
  }

  await client.$connect();
  await client.$queryRaw`SELECT 1`;
  logger.info('PostgreSQL connected');
  return true;
}

async function disconnectDatabase() {
  if (prisma) {
    await prisma.$disconnect();
    prisma = null;
  }
}

module.exports = {
  get prisma() {
    return getPrismaClient();
  },
  getRequiredPrisma,
  connectDatabase,
  disconnectDatabase,
};
