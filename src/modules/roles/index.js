const routes = require('./routes/roles.routes');
const constants = require('./constants/roles.constants');
const service = require('./services/roles.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
