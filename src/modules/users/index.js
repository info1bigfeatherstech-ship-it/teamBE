const routes = require('./routes/users.routes');
const constants = require('./constants/users.constants');
const service = require('./services/users.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
