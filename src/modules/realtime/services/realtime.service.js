const realtimeModel = require('../models/realtime.model');
const constants = require('../constants/realtime.constants');
const logger = require('../../../config/logger');

const { SOCKET_EVENTS, END_REASONS, CLUSTER_EVENT } = constants;
const MAX_TIMER_MS = 2147483647;
const SESSION_BATCH = 1000;

const roomFor = (companyId, userId) => `company:${companyId}:user:${userId}`;

function endReason({ user, expiresAt }, session, now) {
  if (expiresAt <= now) return END_REASONS.TOKEN_EXPIRED;
  if (!session || session.userId !== user.id) return END_REASONS.SESSION_REVOKED;
  if (session.revokedAt) return session.revokedReason || END_REASONS.SESSION_REVOKED;
  if (session.expiresAt.getTime() <= now) return END_REASONS.SESSION_EXPIRED;
  const current = session.user;
  if (!current.isActive) return END_REASONS.USER_DEACTIVATED;
  if (current.companyId !== user.companyId || !current.company?.isActive || !current.role?.isActive) {
    return END_REASONS.ACCESS_REVOKED;
  }
  if (current.roleId !== user.roleId || current.role.code !== user.roleCode) return END_REASONS.ROLE_CHANGED;
  if (current.mustChangePassword) return END_REASONS.PASSWORD_CHANGE_REQUIRED;
  return null;
}

/**
 * Delivers events to users. Each server instance checks the sessions of its own
 * sockets right before sending; other instances are reached through the adapter.
 */
class RealtimeService {
  constructor() {
    this.hubs = new Set();
  }

  async getStatus() {
    return realtimeModel.getStatus(constants.MODULE_NAME);
  }

  isActive() {
    return this.hubs.size > 0;
  }

  attach(io, { sweepMs = constants.SESSION_SWEEP_MS, maxConnections = constants.MAX_CONNECTIONS_PER_USER } = {}) {
    const hub = { io, clustered: false, maxConnections, connections: new Map(), rooms: new Map(), sweeping: false };
    io.on(CLUSTER_EVENT, (batch) => {
      this.deliverLocal(hub, batch).catch((error) =>
        logger.error('Realtime cluster delivery failed', { reason: error.message })
      );
    });
    hub.timer = setInterval(() => this.sweep(hub), sweepMs);
    hub.timer.unref();
    this.hubs.add(hub);
    return hub;
  }

  detach(hub) {
    clearInterval(hub.timer);
    for (const connection of hub.connections.values()) {
      clearTimeout(connection.timer);
    }
    hub.connections.clear();
    hub.rooms.clear();
    this.hubs.delete(hub);
  }

  hasCapacity(hub, user) {
    return (hub.rooms.get(roomFor(user.companyId, user.id))?.size || 0) < hub.maxConnections;
  }

  register(hub, socket, expiresAt) {
    const { user } = socket.data;
    if (!this.hubs.has(hub) || !this.hasCapacity(hub, user)) {
      socket.disconnect(true);
      return;
    }
    const room = roomFor(user.companyId, user.id);
    const connection = { socket, user, room, expiresAt, timer: null };
    hub.connections.set(socket.id, connection);
    if (!hub.rooms.has(room)) hub.rooms.set(room, new Set());
    hub.rooms.get(room).add(connection);
    socket.join(room);

    connection.timer = setTimeout(
      () => this.end(hub, connection, END_REASONS.TOKEN_EXPIRED),
      Math.min(Math.max(expiresAt - Date.now(), 0), MAX_TIMER_MS)
    );
    connection.timer.unref();
    socket.on('disconnect', () => this.forget(hub, connection));
  }

  forget(hub, connection) {
    clearTimeout(connection.timer);
    hub.connections.delete(connection.socket.id);
    const members = hub.rooms.get(connection.room);
    members?.delete(connection);
    if (members?.size === 0) hub.rooms.delete(connection.room);
  }

  end(hub, connection, reason) {
    if (!hub.connections.has(connection.socket.id)) return;
    this.forget(hub, connection);
    connection.socket.emit(SOCKET_EVENTS.SESSION_ENDED, { reason });
    connection.socket.disconnect(true);
  }

  /** Ends invalid connections and returns the ones still allowed. */
  async revalidate(hub, connections) {
    const ids = [...new Set(connections.map((item) => item.user.sessionId))];
    const sessions = new Map();
    for (let i = 0; i < ids.length; i += SESSION_BATCH) {
      for (const session of await realtimeModel.findSessions(ids.slice(i, i + SESSION_BATCH))) {
        sessions.set(session.id, session);
      }
    }
    const now = Date.now();
    return connections.filter((connection) => {
      const reason = endReason(connection, sessions.get(connection.user.sessionId), now);
      if (reason) {
        this.end(hub, connection, reason);
        return false;
      }
      return hub.connections.has(connection.socket.id);
    });
  }

  async sweep(hub) {
    if (hub.sweeping || hub.connections.size === 0) return;
    hub.sweeping = true;
    try {
      await this.revalidate(hub, [...hub.connections.values()]);
    } catch (error) {
      logger.error('Realtime session sweep failed', { reason: error.message });
    } finally {
      hub.sweeping = false;
    }
  }

  sweepAll() {
    return Promise.all([...this.hubs].map((hub) => this.sweep(hub)));
  }

  async deliverLocal(hub, { companyId, deliveries }) {
    const targets = [];
    const byConnection = new Map();
    for (const delivery of deliveries) {
      for (const connection of hub.rooms.get(roomFor(companyId, delivery.userId)) || []) {
        // A role read before this check may be stale; the sweep or revalidation handles that socket.
        if (delivery.roleCode && delivery.roleCode !== connection.user.roleCode) {
          targets.push(connection);
          continue;
        }
        if (!byConnection.has(connection)) {
          byConnection.set(connection, []);
          targets.push(connection);
        }
        byConnection.get(connection).push(...delivery.events);
      }
    }
    if (targets.length === 0) return;
    for (const connection of await this.revalidate(hub, [...new Set(targets)])) {
      for (const [event, payload] of byConnection.get(connection) || []) {
        connection.socket.emit(event, payload);
      }
    }
  }

  /** deliveries: [{ userId, roleCode?, events: [[name, payload]] }]. Never throws. */
  async deliver(companyId, deliveries) {
    if (!this.isActive() || !companyId || deliveries.length === 0) return;
    for (const hub of this.hubs) {
      const batch = { companyId, deliveries };
      try {
        if (hub.clustered) hub.io.serverSideEmit(CLUSTER_EVENT, batch);
      } catch (error) {
        logger.error('Realtime cluster publish failed', { reason: error.message });
      }
      try {
        await this.deliverLocal(hub, batch);
      } catch (error) {
        logger.error('Realtime delivery failed', { reason: error.message });
      }
    }
  }

  emitToUser(companyId, userId, event, payload) {
    return this.deliver(companyId, [{ userId, events: [[event, payload]] }]);
  }
}

module.exports = new RealtimeService();
