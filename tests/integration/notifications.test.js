process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const { io: connectClient } = require('socket.io-client');
const createApp = require('../../src/app');
const env = require('../../src/config/env');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { createSocketServer } = require('../../src/config/socket');
const { publish } = require('../../src/common/events/domain-events');
const { runWithTenantAsync } = require('../../src/common/tenant/context');
const realtime = require('../../src/modules/realtime/services/realtime.service');
const notifications = require('../../src/modules/notifications/services/notifications.service');
const { purgeOldNotifications } = require('../../src/jobs/notifications/notification-cleanup.job');
const { createCompanyFixture } = require('../helpers/company');

const app = createApp();
const prisma = () => getRequiredPrisma();
let f;
let other;
let admin;
let manager;
let lead;
let worker;
let peer;
let outsider;
let noLogin;

async function person(role, managerId) {
  const account = await f.user(role);
  const employee = await f.employee({ login: account, managerId, balance: 20 });
  return { ...account, employeeId: employee.id };
}

async function call(who, method, path, body, status) {
  const pending = f.api(method, path, who.token);
  const response = await (body === undefined ? pending : pending.send(body));
  if (status) assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(response.body)}`);
  else assert.ok(response.status < 300, `${method} ${path}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body.data;
}

const inbox = (who, entityId) =>
  prisma().notification.findMany({
    where: { userId: who.id, ...(entityId ? { entityId } : {}) },
    orderBy: { createdAt: 'asc' },
  });
const types = async (who, entityId) => (await inbox(who, entityId)).map((row) => row.type);
const ownLeave = (who, date) =>
  call(who, 'post', '/leaves/me', { leaveTypeId: f.paid.id, from: date, to: date, reason: 'Family function' }, 201);
const emit = (event) => publish({ companyId: f.companyId, ...event });

before(async () => {
  await connectDatabase();
  f = await createCompanyFixture(app);
  other = await createCompanyFixture(app);
  const adminUser = await prisma().user.findFirst({ where: { companyId: f.companyId } });
  admin = { id: adminUser.id, token: f.admin };
  manager = await person('MANAGER');
  lead = await person('TEAM_LEAD', manager.employeeId);
  worker = await person('EMPLOYEE', manager.employeeId);
  peer = await person('EMPLOYEE', manager.employeeId);
  outsider = await person('EMPLOYEE');
  noLogin = await f.employee({ managerId: manager.employeeId, balance: 5 });
});

after(async () => {
  await f?.destroy();
  await other?.destroy();
  await disconnectDatabase();
});

describe('Notifications', () => {
  it('keeps the status route and requires a company login', async () => {
    const status = await request(app).get('/api/v1/notifications/status');
    assert.equal(status.body.data.persistence, 'ready');
    assert.equal((await request(app).get('/api/v1/notifications')).status, 401);
    assert.equal((await f.api('get', '/notifications', f.platform)).status, 403);
    assert.equal((await f.api('get', '/notifications?unread=maybe')).status, 422);
    assert.equal((await f.api('post', '/notifications/nope/read')).status, 422);
  });

  it('routes leave notifications to the right side', async () => {
    const first = await ownLeave(worker, '2026-04-06');
    assert.deepEqual(await types(manager, first.id), ['leave.created']);
    assert.deepEqual(await types(admin, first.id), []);
    assert.deepEqual(await types(worker, first.id), []);

    await call(manager, 'post', `/leaves/${first.id}/approve`, {}, 200);
    assert.deepEqual(await types(worker, first.id), ['leave.approved']);

    await call(admin, 'post', `/leaves/${first.id}/cancel`, {}, 200);
    assert.deepEqual(await types(worker, first.id), ['leave.approved', 'leave.cancelled']);

    const second = await ownLeave(worker, '2026-04-07');
    await call(worker, 'post', `/leaves/me/${second.id}/cancel`, {}, 200);
    assert.deepEqual(await types(manager, second.id), ['leave.created', 'leave.cancelled']);
    assert.deepEqual(await types(worker, second.id), []);

    const third = await ownLeave(outsider, '2026-04-06');
    assert.deepEqual(await types(admin, third.id), ['leave.created']);
    await call(admin, 'post', `/leaves/${third.id}/reject`, { note: 'Busy week' }, 200);
    const [rejected] = await inbox(outsider, third.id);
    assert.equal(rejected.type, 'leave.rejected');
    assert.match(rejected.body, /Busy week/);

    const fourth = await f.leave(noLogin, '2026-04-08', '2026-04-08', { approve: true });
    assert.deepEqual(await types(manager, fourth.id), ['leave.created']);
    assert.equal(await prisma().notification.count({ where: { entityId: fourth.id } }), 1);
  });

  it('handles correction request events', async () => {
    const row = await prisma().correctionRequest.create({
      data: {
        companyId: f.companyId, employeeId: worker.employeeId, shiftDate: new Date('2026-04-01'),
        checkInAt: new Date('2026-04-01T04:00:00Z'), reason: 'Missed punch', createdByUserId: worker.id,
      },
    });
    const base = { entityId: row.id, employeeId: worker.employeeId };
    await emit({ ...base, type: 'correction_request.created', actorUserId: worker.id });
    await emit({ ...base, type: 'correction_request.approved', actorUserId: manager.id });
    await emit({ ...base, type: 'correction_request.rejected', actorUserId: manager.id });
    await emit({ ...base, type: 'correction_request.cancelled', actorUserId: worker.id });
    assert.deepEqual(await types(manager, row.id), ['correction_request.created', 'correction_request.cancelled']);
    assert.deepEqual(await types(worker, row.id), ['correction_request.approved', 'correction_request.rejected']);
  });

  it('notifies about tasks and projects', async () => {
    const project = await call(admin, 'post', '/tasks/projects', { name: 'Apollo', managerEmployeeId: manager.employeeId });
    assert.deepEqual(await types(manager, project.id), ['project.manager_assigned']);
    const base = `/tasks/projects/${project.id}`;
    await call(manager, 'post', `${base}/leads`, { employeeId: lead.employeeId });
    await call(manager, 'post', `${base}/members`, { employeeIds: [worker.employeeId, peer.employeeId], leadEmployeeId: lead.employeeId });

    const task = await call(manager, 'post', '/tasks', {
      title: 'Ship it', projectId: project.id, assignScope: 'USERS', assigneeIds: [worker.employeeId],
    });
    const path = `/tasks/${task.id}`;
    await call(manager, 'post', `${path}/assignees`, { employeeId: peer.employeeId });
    await call(manager, 'patch', path, { dueDate: '2027-06-01' });
    await call(manager, 'patch', path, { dueDate: '2027-06-01' });
    await call(manager, 'delete', `${path}/assignees/${peer.employeeId}`);
    await call(worker, 'post', `${path}/comments`, { body: 'x'.repeat(1500) });
    await call(worker, 'patch', `${path}/progress`, { status: 'BLOCKED' });
    await call(worker, 'patch', `${path}/progress`, { status: 'DONE' });
    await call(admin, 'post', `${path}/cancel`, {});

    assert.deepEqual(await types(worker, task.id), ['task.assigned', 'task.due_date_changed', 'task.cancelled']);
    assert.deepEqual(await types(peer, task.id), ['task.assigned', 'task.due_date_changed', 'task.unassigned']);
    assert.deepEqual(await types(manager, task.id), ['task.commented', 'task.blocked', 'task.done', 'task.cancelled']);
    assert.deepEqual(await types(lead, task.id), ['task.blocked', 'task.done']);
    assert.deepEqual(await types(admin, task.id), []);
    const [comment] = await inbox(manager, task.id);
    assert.equal(comment.body.length, 500);

    await call(manager, 'delete', `${base}/members/${worker.employeeId}`);
    await call(manager, 'delete', `${base}/leads/${lead.employeeId}`);
    assert.deepEqual(await types(worker, project.id), ['project.member_added', 'project.removed']);
    assert.deepEqual(await types(lead, project.id), ['project.lead_added', 'project.removed']);
  });

  it('skips inactive logins and truncates long text', async () => {
    const gone = await person('EMPLOYEE');
    await prisma().user.update({ where: { id: gone.id }, data: { isActive: false } });
    const task = await call(admin, 'post', '/tasks', { title: 'Quiet', assignScope: 'USERS', assigneeIds: [gone.employeeId] });
    assert.deepEqual(await types(gone, task.id), []);

    const [row] = await runWithTenantAsync({ companyId: f.companyId }, () =>
      notifications.create([{ userId: gone.id, type: 't'.repeat(80), title: 'a'.repeat(300), body: 'b'.repeat(900), entityType: 'e'.repeat(50) }])
    );
    assert.deepEqual([row.type.length, row.title.length, row.body.length, row.entityType.length], [60, 160, 500, 40]);
  });

  it('lists, filters, and marks only own notifications', async () => {
    const total = (await inbox(worker)).length;
    const page = await f.api('get', '/notifications?pageSize=2', worker.token);
    assert.equal(page.body.data.length, 2);
    assert.equal(page.body.meta.total, total);
    assert.equal((await call(worker, 'get', '/notifications/unread-count')).unreadCount, total);

    const id = page.body.data[0].id;
    assert.equal((await f.api('post', `/notifications/${id}/read`, peer.token)).status, 404);
    assert.equal((await other.api('post', `/notifications/${id}/read`)).status, 404);
    assert.equal((await other.ok('get', '/notifications')).length, 0);

    const read = await call(worker, 'post', `/notifications/${id}/read`, undefined, 200);
    const again = await call(worker, 'post', `/notifications/${id}/read`, undefined, 200);
    assert.equal(read.isRead, true);
    assert.equal(again.readAt, read.readAt);
    assert.equal((await call(worker, 'get', '/notifications?unread=false')).length, 1);
    assert.equal((await call(worker, 'get', '/notifications?unread=true')).length, total - 1);

    const peerBefore = (await call(peer, 'get', '/notifications/unread-count')).unreadCount;
    assert.deepEqual(await call(worker, 'post', '/notifications/read-all', undefined, 200), { updated: total - 1, unreadCount: 0 });
    assert.equal((await call(peer, 'get', '/notifications/unread-count')).unreadCount, peerBefore);
  });

  it('purges notifications older than the retention period', async () => {
    const old = await prisma().notification.create({
      data: { companyId: f.companyId, userId: peer.id, type: 'old', title: 'Old', body: 'Old', createdAt: new Date(Date.now() - 91 * 86400000) },
    });
    const before = (await inbox(peer)).length;
    assert.ok((await purgeOldNotifications()) >= 1);
    assert.equal(await prisma().notification.findUnique({ where: { id: old.id } }), null);
    assert.equal((await inbox(peer)).length, before - 1);
  });
});

describe('Realtime', () => {
  let io;
  let url;
  const clients = [];

  function connect(token) {
    return new Promise((resolve, reject) => {
      const socket = connectClient(url, { auth: { token }, transports: ['websocket'], reconnection: false, forceNew: true });
      clients.push(socket);
      socket.received = [];
      socket.onAny((event, payload) => socket.received.push({ event, payload }));
      socket.once('connect', () => resolve(socket));
      socket.once('connect_error', reject);
    });
  }

  function waitFor(socket, event, match = () => true) {
    const seen = socket.received.find((item) => item.event === event && match(item.payload));
    if (seen) return Promise.resolve(seen.payload);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out waiting for ${event}`)), 5000);
      const listener = (payload) => {
        if (!match(payload)) return;
        clearTimeout(timer);
        socket.off(event, listener);
        resolve(payload);
      };
      socket.on(event, listener);
    });
  }

  /** Events on one socket arrive in order, so a marker proves nothing else is pending. */
  async function flush(socket, who, companyId = f.companyId) {
    const marker = crypto.randomUUID();
    await realtime.emitToUser(companyId, who.id, 'test:marker', marker);
    await waitFor(socket, 'test:marker', (value) => value === marker);
    const events = socket.received.filter((item) => item.event !== 'test:marker');
    socket.received.length = 0;
    return events;
  }

  const changes = (events, resource) =>
    events.filter((item) => item.event === 'data:changed' && item.payload.resource === resource).map((item) => item.payload);

  before(async () => {
    const server = http.createServer(app);
    io = createSocketServer(server, { sweepMs: 60000, maxConnections: 3 });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}`;
  });

  after(async () => {
    clients.forEach((socket) => socket.close());
    await io?.close();
  });

  it('refuses platform admins and limits connections', async () => {
    await assert.rejects(connect(f.platform), (error) => error.data.code === 'FORBIDDEN');
    const user = await f.user('EMPLOYEE');
    const open = [await connect(user.token), await connect(user.token), await connect(user.token)];
    await assert.rejects(connect(user.token), (error) => error.data.code === 'RATE_LIMITED');
    open.forEach((socket) => socket.close());
  });

  it('delivers only to allowed users of the same company', async () => {
    const foreign = { id: (await prisma().user.findFirst({ where: { companyId: other.companyId } })).id, token: other.admin };
    const sockets = {};
    for (const [name, who] of Object.entries({ admin, manager, worker, outsider, foreign })) {
      sockets[name] = await connect(who.token);
    }
    sockets.outsider.emit('join', `company:${f.companyId}:user:${worker.id}`);

    const leave = await ownLeave(worker, '2026-05-04');
    const created = await waitFor(sockets.manager, 'notification:new');
    assert.equal(created.notification.entityId, leave.id);
    assert.equal(created.unreadCount, (await call(manager, 'get', '/notifications/unread-count')).unreadCount);

    const [change] = changes(await flush(sockets.manager, manager), 'leave');
    assert.deepEqual(Object.keys(change).sort(), ['action', 'at', 'id', 'resource']);
    assert.equal(change.id, leave.id);
    assert.equal(changes(await flush(sockets.admin, admin), 'leave').length, 1);
    assert.equal(changes(await flush(sockets.worker, worker), 'leave').length, 1);
    assert.deepEqual(await flush(sockets.outsider, outsider), []);
    assert.deepEqual(await flush(sockets.foreign, foreign, other.companyId), []);

    await call(manager, 'post', `/notifications/${created.notification.id}/read`, undefined, 200);
    const read = await waitFor(sockets.manager, 'notification:read');
    assert.equal(read.id, created.notification.id);
    assert.equal(read.unreadCount, created.unreadCount - 1);
    await flush(sockets.manager, manager);

    // A reporting change applies to the very next event.
    await prisma().employee.update({ where: { id: worker.employeeId }, data: { reportingManagerId: null } });
    await emit({ type: 'attendance.changed', entityId: null, employeeId: worker.employeeId, actorUserId: null });
    assert.deepEqual(await flush(sockets.manager, manager), []);
    await prisma().employee.update({ where: { id: worker.employeeId }, data: { reportingManagerId: manager.employeeId } });

    await flush(sockets.worker, worker);
    const task = await call(admin, 'post', '/tasks', { title: 'Live', assignScope: 'USERS', assigneeIds: [worker.employeeId, peer.employeeId] });
    assert.equal(changes(await flush(sockets.worker, worker), 'task')[0].action, 'created');
    assert.deepEqual(await flush(sockets.manager, manager), []);
    await call(admin, 'delete', `/tasks/${task.id}/assignees/${worker.employeeId}`);
    const removed = await flush(sockets.worker, worker);
    assert.deepEqual(changes(removed, 'task'), []);
    assert.equal(changes(removed, 'dashboard').length, 1);

    Object.values(sockets).forEach((socket) => socket.close());
  });

  async function expectEnd(socket, reason, trigger) {
    const closed = new Promise((resolve) => socket.once('disconnect', resolve));
    await trigger();
    assert.equal((await waitFor(socket, 'session:ended')).reason, reason);
    assert.equal(await closed, 'io server disconnect');
  }

  it('disconnects after logout before delivering', async () => {
    const user = await f.user('EMPLOYEE');
    const socket = await connect(user.token);
    await call(user, 'post', '/auth/logout', {}, 200);
    await expectEnd(socket, 'LOGOUT', () => realtime.emitToUser(f.companyId, user.id, 'data:changed', {}));
    assert.equal(socket.received.some((item) => item.event === 'data:changed'), false);
  });

  it('disconnects on role change, deactivation, and token expiry', async () => {
    const changed = await f.user('MANAGER');
    const employeeRole = await prisma().role.findUnique({ where: { code: 'EMPLOYEE' } });
    const first = await connect(changed.token);
    await prisma().user.update({ where: { id: changed.id }, data: { roleId: employeeRole.id } });
    await expectEnd(first, 'ROLE_CHANGED', () => realtime.sweepAll());

    const second = await connect(changed.token);
    await prisma().user.update({ where: { id: changed.id }, data: { isActive: false } });
    await expectEnd(second, 'USER_DEACTIVATED', () => realtime.sweepAll());

    const { sub, sid, role, type } = jwt.decode(peer.token);
    const shortLived = jwt.sign({ sub, sid, role, type }, env.jwt.accessSecret, { algorithm: 'HS256', expiresIn: 2 });
    await expectEnd(await connect(shortLived), 'TOKEN_EXPIRED', async () => {});
  });

  it('delivers across instances through Redis', async (t) => {
    const redis = require('../../src/config/redis');
    if (!(await redis.connectRedis())) return t.skip('Redis is not available');
    const servers = [];
    try {
      const localUrl = url;
      for (let i = 0; i < 2; i += 1) {
        const server = http.createServer(app);
        servers.push(createSocketServer(server));
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        url = `http://127.0.0.1:${server.address().port}`;
      }
      const socket = await connect(worker.token);
      url = localUrl;
      const hubs = [...realtime.hubs];
      const sender = hubs.find((hub) => hub.io === servers[0]);
      await new Promise((resolve) => setTimeout(resolve, 300));
      sender.io.serverSideEmit('realtime:deliver', {
        companyId: f.companyId,
        deliveries: [{ userId: worker.id, events: [['test:cluster', 'ok']] }],
      });
      assert.equal(await waitFor(socket, 'test:cluster'), 'ok');
      socket.close();
    } finally {
      await Promise.all(servers.map((server) => server.close()));
      await redis.disconnectRedis();
    }
  });

  it('never fails a business action when delivery fails', async () => {
    const socket = await connect(worker.token);
    const original = realtime.deliverLocal;
    realtime.deliverLocal = async () => { throw new Error('boom'); };
    try {
      await call(admin, 'post', '/tasks', { title: 'Still works', assignScope: 'USERS', assigneeIds: [worker.employeeId] }, 201);
    } finally {
      realtime.deliverLocal = original;
      socket.close();
    }
  });
});
