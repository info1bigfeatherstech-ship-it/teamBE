const { Pool } = require('pg');
const { PrismaPg } = require('@prisma/adapter-pg');
const env = require('./env');
const logger = require('./logger');
const { createTenantExtension } = require('../common/tenant/prisma-tenant');
const { assertSafeRoleName, wrapPoolWithTenantSession } = require('../common/tenant/rls-session');

let prisma = null;
let pool = null;
let prismaUnavailable = false;

function createPool() {
  const options = {
    connectionString: env.databaseUrl,
  };

  if (env.appDbRole) {
    assertSafeRoleName(env.appDbRole);
    options.options = `-c role=${env.appDbRole}`;
  }

  return wrapPoolWithTenantSession(new Pool(options));
}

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
    pool = createPool();
    const adapter = new PrismaPg(pool);

    prisma = new PrismaClient({
      adapter,
      log: env.isProduction ? ['error'] : ['error', 'warn'],
    }).$extends(createTenantExtension());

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

async function assertRestrictedDatabaseRole(client) {
  const [row] = await client.$queryRaw`
    SELECT current_user AS role, r.rolsuper AS super, r.rolbypassrls AS bypass
    FROM pg_roles r
    WHERE r.rolname = current_user
  `;

  if (!row) {
    throw new Error('Could not read the current database role');
  }

  if (row.super || row.bypass) {
    const message = `Database role '${row.role}' can bypass row-level security`;
    if (env.isProduction) {
      throw new Error(message);
    }
    logger.warn(message);
  }
}

async function connectDatabase() {
  const client = getPrismaClient();

  if (!client) {
    logger.warn('Database connection skipped.');
    return false;
  }

  await client.$connect();
  await client.$queryRaw`SELECT 1`;
  await assertRestrictedDatabaseRole(client);
  logger.info('PostgreSQL connected');
  return true;
}

async function disconnectDatabase() {
  if (prisma) {
    await prisma.$disconnect();
    prisma = null;
  }
  if (pool) {
    await pool.end();
    pool = null;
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
