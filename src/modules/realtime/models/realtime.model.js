const { getRequiredPrisma } = require('../../../config/database');
const { runWithRlsBypass } = require('../../../common/tenant/context');

class RealtimeModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'ready',
    };
  }

  /** Trusted lookup across companies, like the handshake check. */
  findSessions(sessionIds) {
    return runWithRlsBypass(() =>
      getRequiredPrisma().userSession.findMany({
        where: { id: { in: sessionIds } },
        select: {
          id: true,
          userId: true,
          expiresAt: true,
          revokedAt: true,
          revokedReason: true,
          user: {
            select: {
              isActive: true,
              companyId: true,
              roleId: true,
              mustChangePassword: true,
              role: { select: { code: true, isActive: true } },
              company: { select: { isActive: true } },
            },
          },
        },
      })
    );
  }
}

module.exports = new RealtimeModel();
