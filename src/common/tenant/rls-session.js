const { getRlsSession } = require('./context');

const ROLE_NAME_REGEX = /^[a-z_][a-z0-9_]*$/;

function assertSafeRoleName(roleName) {
  if (!ROLE_NAME_REGEX.test(roleName)) {
    throw new Error('APP_DB_ROLE must be a simple PostgreSQL role name');
  }
}

/**
 * Sets tenant GUCs on a pooled connection at checkout. Values are overwritten on
 * every checkout so a previous request cannot leak into the next one.
 */
async function applyTenantSession(client) {
  const session = getRlsSession();
  await client.query(
    `SELECT
       set_config('app.bypass_rls', $1, false),
       set_config('app.company_id', $2, false),
       set_config('app.platform_admin', $3, false)`,
    [session.bypassRls, session.companyId, session.platformAdmin]
  );
}

function wrapPoolWithTenantSession(pool) {
  const originalConnect = pool.connect.bind(pool);

  pool.connect = function connect(callback) {
    if (typeof callback === 'function') {
      originalConnect((error, client, done) => {
        if (error) {
          callback(error);
          return;
        }
        applyTenantSession(client)
          .then(() => callback(null, client, done))
          .catch((sessionError) => {
            done(sessionError);
            callback(sessionError);
          });
      });
      return undefined;
    }

    return originalConnect().then(async (client) => {
      try {
        await applyTenantSession(client);
        return client;
      } catch (error) {
        client.release(error);
        throw error;
      }
    });
  };

  return pool;
}

module.exports = {
  assertSafeRoleName,
  applyTenantSession,
  wrapPoolWithTenantSession,
};
