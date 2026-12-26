const routes = require('./routes/dashboard.routes');
const constants = require('./constants/dashboard.constants');
const service = require('./services/dashboard.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
