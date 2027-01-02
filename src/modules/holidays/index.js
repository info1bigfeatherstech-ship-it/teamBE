const routes = require('./routes/holidays.routes');
const constants = require('./constants/holidays.constants');
const service = require('./services/holidays.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
