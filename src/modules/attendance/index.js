const routes = require('./routes/attendance.routes');
const constants = require('./constants/attendance.constants');
const service = require('./services/attendance.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
