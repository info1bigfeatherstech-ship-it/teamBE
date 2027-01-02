const routes = require('./routes/realtime.routes');
const constants = require('./constants/realtime.constants');
const service = require('./services/realtime.service');
const { registerRealtimeEvents } = require('./services/realtime-events.service');

registerRealtimeEvents();

module.exports = {
  name: constants.MODULE_NAME,
  routePrefix: constants.ROUTE_PREFIX,
  routes,
  service,
};
