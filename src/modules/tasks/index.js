const routes = require('./routes/tasks.routes');
const constants = require('./constants/tasks.constants');
const service = require('./services/tasks.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
