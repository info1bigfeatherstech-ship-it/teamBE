const MODULE_NAME = 'realtime';
const ROUTE_PREFIX = '/realtime';

const SOCKET_EVENTS = {
  NOTIFICATION_NEW: 'notification:new',
  NOTIFICATION_READ: 'notification:read',
  DATA_CHANGED: 'data:changed',
  SESSION_ENDED: 'session:ended',
};

const RESOURCES = ['task', 'project', 'leave', 'correction_request', 'attendance', 'dashboard'];

const END_REASONS = {
  TOKEN_EXPIRED: 'TOKEN_EXPIRED',
  SESSION_EXPIRED: 'SESSION_EXPIRED',
  SESSION_REVOKED: 'SESSION_REVOKED',
  USER_DEACTIVATED: 'USER_DEACTIVATED',
  ROLE_CHANGED: 'ROLE_CHANGED',
  ACCESS_REVOKED: 'ACCESS_REVOKED',
  PASSWORD_CHANGE_REQUIRED: 'PASSWORD_CHANGE_REQUIRED',
};

const MAX_CONNECTIONS_PER_USER = 10;
// Clients only listen, so incoming packets stay small.
const MAX_PAYLOAD_BYTES = 16 * 1024;
const SESSION_SWEEP_MS = 15000;
const CLUSTER_EVENT = 'realtime:deliver';

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  SOCKET_EVENTS,
  RESOURCES,
  END_REASONS,
  MAX_CONNECTIONS_PER_USER,
  MAX_PAYLOAD_BYTES,
  SESSION_SWEEP_MS,
  CLUSTER_EVENT,
};
