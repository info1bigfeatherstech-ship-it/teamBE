const routes = require('./routes/corrections.routes');
const constants = require('./constants/corrections.constants');
const service = require('./services/corrections.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
