const routes = require('./routes/devices.routes');
const constants = require('./constants/devices.constants');
const service = require('./services/devices.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
