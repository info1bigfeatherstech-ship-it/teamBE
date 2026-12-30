const { AsyncLocalStorage } = require('async_hooks');
const { ForbiddenError } = require('../errors/AppError');

const storage = new AsyncLocalStorage();

function runWithTenant(tenant, callback) {
  return storage.run(tenant, callback);
}

/** Same as runWithTenant, but keeps the store for an awaited async job or test. */
function runWithTenantAsync(tenant, callback) {
  return storage.run(tenant, async () => callback());
}

/** Trusted server paths such as login, refresh, and background jobs. */
function runWithRlsBypass(callback) {
  const current = storage.getStore() || {};
  // Await inside the store so lazy Prisma promises still run with bypass enabled.
  return storage.run({ ...current, bypassRls: true }, async () => callback());
}

function getTenant() {
  return storage.getStore() || null;
}

function getCompanyId() {
  return getTenant()?.companyId || null;
}

function isPlatformAdminContext() {
  return Boolean(getTenant()?.platformAdmin);
}

function requireCompanyId() {
  const companyId = getCompanyId();
  if (!companyId) {
    throw new ForbiddenError('Company context is required');
  }
  return companyId;
}

function isTestProcess() {
  return Boolean(
    process.env.NODE_TEST_CONTEXT ||
      process.env.npm_lifecycle_event === 'test' ||
      process.argv.includes('--test')
  );
}

/**
 * Bypass is allowed only for trusted server work, or for test fixtures that talk
 * to Prisma without an HTTP tenant. Authenticated HTTP requests never take this path.
 */
function shouldBypassRls() {
  if (getTenant()?.bypassRls) {
    return true;
  }
  return !getTenant() && isTestProcess();
}

function getRlsSession() {
  const tenant = getTenant();
  const bypass = shouldBypassRls();
  return {
    bypassRls: bypass ? 'on' : 'off',
    companyId: bypass ? '' : tenant?.companyId || '',
    platformAdmin: !bypass && tenant?.platformAdmin ? 'on' : 'off',
  };
}

/** Adds the current company to a Prisma where clause when a company login is active. */
function scopedWhere(where = {}) {
  const companyId = getCompanyId();
  return companyId ? { ...where, companyId } : where;
}

function withCompanyId(data = {}) {
  return { ...data, companyId: requireCompanyId() };
}

module.exports = {
  runWithTenant,
  runWithTenantAsync,
  runWithRlsBypass,
  getTenant,
  getCompanyId,
  isPlatformAdminContext,
  requireCompanyId,
  shouldBypassRls,
  getRlsSession,
  scopedWhere,
  withCompanyId,
};
