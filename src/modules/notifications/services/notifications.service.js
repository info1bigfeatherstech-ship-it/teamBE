const notificationsModel = require('../models/notifications.model');
const notificationsConstants = require('../constants/notifications.constants');

class NotificationsService {
  async getStatus() {
    return notificationsModel.getStatus(notificationsConstants.MODULE_NAME);
  }
}

module.exports = new NotificationsService();
