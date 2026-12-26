const routes = require('./routes/leaves.routes');
const constants = require('./constants/leaves.constants');
const service = require('./services/leaves.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
