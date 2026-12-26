const routes = require('./routes/auth.routes');
const constants = require('./constants/auth.constants');
const service = require('./services/auth.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
