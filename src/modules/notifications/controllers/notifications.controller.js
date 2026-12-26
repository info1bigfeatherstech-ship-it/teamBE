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
}

module.exports = new NotificationsController();
