function status(payload) {
  return {
    module: payload.module,
    persistence: payload.persistence,
  };
}

const iso = (value) => (value ? new Date(value).toISOString() : null);

function notification(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    body: row.body,
    entityType: row.entityType,
    entityId: row.entityId,
    isRead: Boolean(row.readAt),
    readAt: iso(row.readAt),
    createdAt: iso(row.createdAt),
  };
}

module.exports = {
  status,
  notification,
  notifications: (rows) => rows.map(notification),
};
