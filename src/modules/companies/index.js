const routes = require('./routes/companies.routes');
const constants = require('./constants/companies.constants');
const service = require('./services/companies.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
