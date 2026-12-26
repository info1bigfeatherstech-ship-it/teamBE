const routes = require('./routes/settings.routes');
const constants = require('./constants/settings.constants');
const service = require('./services/settings.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
