const notificationsService = require('../services/notifications.service');
const notificationsView = require('../views/notifications.view');
const asyncHandler = require('../../../common/utils/async-handler');
const { success } = require('../../../common/utils/api-response');

class NotificationsController {
  getStatus = asyncHandler(async (req, res) => {
    const status = await notificationsService.getStatus();
    return success(res, {
      message: 'Notifications module is ready',
      data: notificationsView.status(status),
    });
  });

  list = asyncHandler(async (req, res) => {
    const result = await notificationsService.list(req.validated.query, req.user);
    return success(res, {
      message: 'Notifications fetched successfully',
      data: notificationsView.notifications(result.items),
      meta: result.meta,
    });
  });

  unreadCount = asyncHandler(async (req, res) =>
    success(res, {
      message: 'Unread count fetched successfully',
      data: await notificationsService.unreadCount(req.user),
    })
  );

  markRead = asyncHandler(async (req, res) => {
    const row = await notificationsService.markRead(req.validated.params.id, req.user);
    return success(res, { message: 'Notification marked as read', data: notificationsView.notification(row) });
  });

  markAllRead = asyncHandler(async (req, res) =>
    success(res, {
      message: 'All notifications marked as read',
      data: await notificationsService.markAllRead(req.user),
    })
  );
}

module.exports = new NotificationsController();
