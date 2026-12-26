const routes = require('./routes/notifications.routes');
const constants = require('./constants/notifications.constants');
const service = require('./services/notifications.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
