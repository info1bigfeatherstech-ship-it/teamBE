const routes = require('./routes/punches.routes');
const constants = require('./constants/punches.constants');
const service = require('./services/punches.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
