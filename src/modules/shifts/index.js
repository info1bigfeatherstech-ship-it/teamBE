const routes = require('./routes/shifts.routes');
const constants = require('./constants/shifts.constants');
const service = require('./services/shifts.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
