const routes = require('./routes/reports.routes');
const constants = require('./constants/reports.constants');
const service = require('./services/reports.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
