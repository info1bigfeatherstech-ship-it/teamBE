const routes = require('./routes/employees.routes');
const constants = require('./constants/employees.constants');
const service = require('./services/employees.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
