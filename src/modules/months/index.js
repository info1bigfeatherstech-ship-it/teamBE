const routes = require('./routes/months.routes');
const constants = require('./constants/months.constants');
const service = require('./services/months.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
