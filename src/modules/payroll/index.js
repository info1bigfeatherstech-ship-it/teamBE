const routes = require('./routes/payroll.routes');
const constants = require('./constants/payroll.constants');
const service = require('./services/payroll.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
