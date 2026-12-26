const routes = require('./routes/audit.routes');
const constants = require('./constants/audit.constants');
const service = require('./services/audit.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
