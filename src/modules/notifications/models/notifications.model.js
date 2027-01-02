const { getRequiredPrisma } = require('../../../config/database');
const { mapPrismaError } = require('../../../common/errors/prisma-error');
const { requireCompanyId } = require('../../../common/tenant/context');

async function run(work, message) {
  try {
    return await work(getRequiredPrisma(), requireCompanyId());
  } catch (error) {
    throw mapPrismaError(error, message);
  }
}

class NotificationsModel {
  async getStatus(moduleName) {
    return {
      module: moduleName,
      persistence: 'ready',
    };
  }

  list(userId, { unread, skip, take }) {
    return run(async (db, companyId) => {
      const where = { companyId, userId };
      if (unread === true) where.readAt = null;
      if (unread === false) where.readAt = { not: null };
      const [items, total] = await Promise.all([
        db.notification.findMany({ where, skip, take, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
        db.notification.count({ where }),
      ]);
      return { items, total };
    }, 'Failed to fetch notifications');
  }

  countUnread(userId) {
    return run(
      (db, companyId) => db.notification.count({ where: { companyId, userId, readAt: null } }),
      'Failed to count notifications'
    );
  }

  countUnreadByUser(userIds) {
    return run(async (db, companyId) => {
      const rows = await db.notification.groupBy({
        by: ['userId'],
        where: { companyId, userId: { in: userIds }, readAt: null },
        _count: { _all: true },
      });
      return new Map(rows.map((row) => [row.userId, row._count._all]));
    }, 'Failed to count notifications');
  }

  /** Keeps the first readAt when the notification was already read. */
  markRead(userId, id) {
    return run(async (db, companyId) => {
      const { count } = await db.notification.updateMany({
        where: { id, companyId, userId, readAt: null },
        data: { readAt: new Date() },
      });
      const notification = await db.notification.findFirst({ where: { id, companyId, userId } });
      return { notification, changed: count > 0 };
    }, 'Failed to update notification');
  }

  markAllRead(userId, readAt) {
    return run(async (db, companyId) => {
      const { count } = await db.notification.updateMany({
        where: { companyId, userId, readAt: null },
        data: { readAt },
      });
      return count;
    }, 'Failed to update notifications');
  }

  createMany(rows) {
    return run(
      (db, companyId) => db.notification.createManyAndReturn({ data: rows.map((row) => ({ ...row, companyId })) }),
      'Failed to create notifications'
    );
  }

  findUserName(id) {
    return run(
      (db, companyId) => db.user.findFirst({ where: { id, companyId }, select: { firstName: true, lastName: true } }),
      'Failed to fetch user'
    );
  }

  findLeave(id) {
    return run(
      (db, companyId) =>
        db.leaveRequest.findFirst({
          where: { id, companyId },
          select: {
            id: true, employeeId: true, fromDate: true, toDate: true, decisionNote: true,
            decidedByUserId: true, cancellationReason: true, leaveType: { select: { name: true } },
          },
        }),
      'Failed to fetch leave request'
    );
  }

  findCorrection(id) {
    return run(
      (db, companyId) =>
        db.correctionRequest.findFirst({
          where: { id, companyId },
          select: { id: true, employeeId: true, shiftDate: true, decisionNote: true, decidedByUserId: true },
        }),
      'Failed to fetch correction request'
    );
  }
}

module.exports = new NotificationsModel();
