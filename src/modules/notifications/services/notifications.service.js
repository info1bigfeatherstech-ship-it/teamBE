const notificationsModel = require('../models/notifications.model');
const { MODULE_NAME, MAX_LENGTHS } = require('../constants/notifications.constants');
const notificationsView = require('../views/notifications.view');
const realtimeService = require('../../realtime/services/realtime.service');
const { SOCKET_EVENTS } = require('../../realtime/constants/realtime.constants');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');
const { NotFoundError } = require('../../../common/errors/AppError');
const { requireCompanyId } = require('../../../common/tenant/context');
const logger = require('../../../config/logger');

/** Cuts by code point so an emoji is never split in half. */
function truncate(value, max) {
  const text = String(value ?? '').replace(/\u0000/g, '');
  const chars = Array.from(text);
  return chars.length <= max ? text : `${chars.slice(0, max - 1).join('').trimEnd()}…`;
}

class NotificationsService {
  async getStatus() {
    return notificationsModel.getStatus(MODULE_NAME);
  }

  async list(query, user) {
    const { page, pageSize, skip, take } = getPagination(query);
    const { items, total } = await notificationsModel.list(user.id, { unread: query.unread, skip, take });
    return { items, meta: getPaginationMeta({ page, pageSize, total }) };
  }

  async unreadCount(user) {
    return { unreadCount: await notificationsModel.countUnread(user.id) };
  }

  async markRead(id, user) {
    const { notification, changed } = await notificationsModel.markRead(user.id, id);
    if (!notification) {
      throw new NotFoundError('Notification not found');
    }
    if (changed) {
      await this.pushRead(user.id, { id, all: false, readAt: notification.readAt.toISOString() });
    }
    return notification;
  }

  async markAllRead(user) {
    const readAt = new Date();
    const updated = await notificationsModel.markAllRead(user.id, readAt);
    const unreadCount = await notificationsModel.countUnread(user.id);
    if (updated > 0) {
      await this.pushRead(user.id, { id: null, all: true, readAt: readAt.toISOString() }, unreadCount);
    }
    return { updated, unreadCount };
  }

  async pushRead(userId, payload, knownCount) {
    if (!realtimeService.isActive()) return;
    try {
      const unreadCount = knownCount ?? (await notificationsModel.countUnread(userId));
      await realtimeService.emitToUser(requireCompanyId(), userId, SOCKET_EVENTS.NOTIFICATION_READ, {
        ...payload,
        unreadCount,
      });
    } catch (error) {
      logger.error('Notification read push failed', { reason: error.message });
    }
  }

  /** rows: [{ userId, type, title, body, entityType, entityId }] */
  async create(rows, actorUserId = null) {
    const seen = new Set();
    const data = rows
      .filter((row) => {
        const key = `${row.userId}:${row.type}`;
        if (!row.userId || row.userId === actorUserId || seen.has(key)) return false;
        seen.add(key);
        return true;
      })
      .map((row) => ({
        userId: row.userId,
        type: truncate(row.type, MAX_LENGTHS.type),
        title: truncate(row.title, MAX_LENGTHS.title),
        body: truncate(row.body, MAX_LENGTHS.body),
        entityType: row.entityType ? truncate(row.entityType, MAX_LENGTHS.entityType) : null,
        entityId: row.entityId || null,
      }));
    if (data.length === 0) return [];

    const created = await notificationsModel.createMany(data);
    if (realtimeService.isActive()) {
      try {
        const counts = await notificationsModel.countUnreadByUser([...new Set(created.map((row) => row.userId))]);
        await realtimeService.deliver(
          requireCompanyId(),
          created.map((row) => ({
            userId: row.userId,
            events: [[SOCKET_EVENTS.NOTIFICATION_NEW, {
              notification: notificationsView.notification(row),
              unreadCount: counts.get(row.userId) || 0,
            }]],
          }))
        );
      } catch (error) {
        logger.error('Notification push failed', { reason: error.message });
      }
    }
    return created;
  }
}

module.exports = new NotificationsService();
module.exports.truncate = truncate;
