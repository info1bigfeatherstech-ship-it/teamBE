const routes = require('./routes/documents.routes');
const constants = require('./constants/documents.constants');
const service = require('./services/documents.service');

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
