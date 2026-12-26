const routes = require('./routes/organization.routes');
const constants = require('./constants/organization.constants');
const service = require('./services/organization.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
