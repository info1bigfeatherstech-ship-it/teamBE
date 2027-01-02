process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { createCompanyFixture } = require('../helpers/company');
const { subscribe } = require('../../src/common/events/domain-events');
const { runWithTenantAsync } = require('../../src/common/tenant/context');
const { addDays, toDateOnly } = require('../../src/modules/shifts/utils/shift-time');
const attendanceService = require('../../src/modules/attendance/services/attendance.service');
const attendanceModel = require('../../src/modules/attendance/models/attendance.model');

const app = createApp();
const HOUR = 60 * 60 * 1000;
const MINUTE = 60 * 1000;
const events = [];
subscribe((event) => {
  events.push(event);
});

/** A fixed-offset zone where the local hour is now `hour`, so tests stay clear of midnight. */
function zoneAt(hour) {
  let offset = hour - new Date().getUTCHours();
  if (offset > 12) offset -= 24;
  if (offset < -11) offset += 24;
  const name = offset === 0 ? 'Etc/GMT' : `Etc/GMT${offset > 0 ? '-' : '+'}${Math.abs(offset)}`;
  const suffix = `${offset < 0 ? '-' : '+'}${String(Math.abs(offset)).padStart(2, '0')}:00`;
  const today = new Date(Date.now() + offset * HOUR).toISOString().slice(0, 10);
  return { name, today, at: (date, time) => `${date}T${time}:00${suffix}` };
}

async function setup(hour, shift) {
  const f = await createCompanyFixture(app);
  const zone = zoneAt(hour);
  const prisma = getRequiredPrisma();
  await prisma.company.update({ where: { id: f.companyId }, data: { timezone: zone.name } });
  await prisma.shift.update({
    where: { id: f.shift.id },
    data: { startTime: '09:00', endTime: '17:00', breakMinutes: 0, weeklyOffDays: [], ...shift },
  });
  f.zone = zone;
  f.ago = (days) => addDays(zone.today, -days);
  f.person = async (role = 'EMPLOYEE', managerId) => {
    const account = await f.user(role);
    const employee = await f.employee({ login: account, managerId });
    return { ...employee, userId: account.id, token: account.token };
  };
  f.call = async (method, path, who, body, status = 200) => {
    const call = f.api(method, path, who?.token || f.admin);
    const response = await (body === undefined ? call : call.send(body));
    assert.equal(response.status, status, `${method} ${path}: ${JSON.stringify(response.body)}`);
    return status < 300 ? response.body.data : response.body;
  };
  f.events = (type) => events.filter((e) => e.companyId === f.companyId && e.type === type);
  f.setMonth = (date, status) =>
    prisma.attendanceMonth.upsert({
      where: { companyId_month: { companyId: f.companyId, month: date.slice(0, 7) } },
      create: { companyId: f.companyId, month: date.slice(0, 7), status },
      update: { status },
    });
  return f;
}

const R = '/corrections/requests';
const REASON = 'Forgot to punch';

describe('Attendance correction requests', () => {
  let f;
  let manager;
  let hr;
  let worker;
  let outsider;
  const body = (date, extra = {}) => ({
    shiftDate: date,
    checkInAt: f.zone.at(date, '09:00'),
    checkOutAt: f.zone.at(date, '17:00'),
    reason: REASON,
    ...extra,
  });
  const submit = (who, date, extra) => f.call('post', `${R}/me`, who, body(date, extra), 201);

  before(async () => {
    await connectDatabase();
    f = await setup(12);
    manager = await f.person('MANAGER');
    hr = await f.person('HR');
    worker = await f.person('EMPLOYEE', manager.id);
    outsider = await f.person();
  });

  after(async () => {
    await f?.destroy();
    await disconnectDatabase();
  });

  it('validates the request', async () => {
    const day = f.ago(3);
    const bad = (extra, status = 422) => f.call('post', `${R}/me`, worker, body(day, extra), status);
    await bad({ checkInAt: undefined, checkOutAt: undefined });
    await bad({ checkInAt: `${day}T09:00:00` });
    await bad({ checkOutAt: f.zone.at(day, '08:00') });
    await bad({ reason: 'no' });
    await bad({ checkOutAt: new Date(Date.parse(f.zone.at(day, '09:00')) + 30000).toISOString() }, 409);
    const outside = await bad({ checkOutAt: f.zone.at(f.ago(2), '09:00') }, 409);
    assert.equal(outside.details.field, 'checkOutAt');
    await bad({ checkInAt: f.zone.at(f.ago(4), '09:00') }, 409);
    await f.call('post', `${R}/me`, worker, body(f.ago(-1)), 409);
    await f.call('post', `${R}/me`, worker, body(f.zone.today, { checkOutAt: f.zone.at(f.zone.today, '20:00') }), 409);
    await f.call('post', `${R}/me`, worker, body('2026-02-20'), 409);
    await f.call('post', `${R}/me`, null, body(day), 404);
  });

  it('creates, lists, and cancels own requests', async () => {
    const day = f.ago(3);
    const results = await Promise.all([1, 2].map(() => f.api('post', `${R}/me`, worker.token).send(body(day))));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
    const created = results.find((r) => r.status === 201).body.data;
    assert.equal(created.status, 'PENDING');
    assert.equal(created.shiftDate, day);
    assert.equal(f.events('correction_request.created').filter((e) => e.entityId === created.id).length, 1);

    assert.equal((await f.call('get', `${R}/me?status=PENDING`, worker)).length, 1);
    assert.equal((await f.call('get', `${R}/me/${created.id}`, worker)).id, created.id);
    await f.call('get', `${R}/me/${created.id}`, outsider, undefined, 404);
    await f.call('post', `${R}/me/${created.id}/cancel`, outsider, undefined, 404);

    const cancelled = await f.call('post', `${R}/me/${created.id}/cancel`, worker);
    assert.equal(cancelled.status, 'CANCELLED');
    assert.ok(cancelled.cancelledAt);
    await f.call('post', `${R}/me/${created.id}/cancel`, worker, undefined, 409);
    await f.call('post', `${R}/${created.id}/approve`, hr, {}, 409);
    assert.equal(f.events('correction_request.cancelled').length, 1);
  });

  it('scopes reads and decisions', async () => {
    const day = f.ago(4);
    const mine = await submit(worker, day);
    const other = await submit(outsider, day);
    const own = await submit(manager, day);
    const hrOwn = await submit(hr, day);

    await f.call('get', R, worker, undefined, 403);
    await f.call('post', `${R}/${mine.id}/approve`, worker, {}, 403);
    const scoped = await f.call('get', `${R}?status=PENDING`, manager);
    assert.deepEqual(scoped.map((r) => r.id).sort(), [mine.id, own.id].sort());
    assert.equal((await f.call('get', `${R}?status=PENDING`, hr)).length, 4);
    await f.call('get', `${R}/${other.id}`, manager, undefined, 404);
    await f.call('post', `${R}/${other.id}/approve`, manager, {}, 404);
    await f.call('post', `${R}/${own.id}/approve`, manager, {}, 403);
    await f.call('post', `${R}/${hrOwn.id}/approve`, hr, {}, 403);
    await f.call('post', `${R}/${mine.id}/reject`, manager, {}, 422);

    const rejected = await f.call('post', `${R}/${mine.id}/reject`, manager, { note: 'Not on site' });
    assert.equal(rejected.status, 'REJECTED');
    assert.equal(rejected.decidedBy.id, manager.userId);
    assert.equal(f.events('correction_request.rejected').length, 1);
    for (const [who, r] of [[outsider, other], [manager, own], [hr, hrOwn]]) {
      await f.call('post', `${R}/me/${r.id}/cancel`, who);
    }
  });

  it('rechecks the reporting manager inside the transaction', async (t) => {
    const model = require('../../src/modules/corrections/models/correction-requests.model');
    const request = await submit(worker, f.ago(5));
    const original = model.decide.bind(model);
    const prisma = getRequiredPrisma();
    t.mock.method(model, 'decide', async (args) => {
      await prisma.employee.update({ where: { id: worker.id }, data: { reportingManagerId: null } });
      return original(args);
    });
    await f.call('post', `${R}/${request.id}/approve`, manager, {}, 403);
    await prisma.employee.update({ where: { id: worker.id }, data: { reportingManagerId: manager.id } });
    await f.call('post', `${R}/me/${request.id}/cancel`, worker);
  });

  it('approves once and applies both punches', async () => {
    const day = f.ago(6);
    const request = await submit(worker, day);
    const results = await Promise.all(
      [manager, hr].map((who) => f.api('post', `${R}/${request.id}/approve`, who.token).send({ note: 'Confirmed' }))
    );
    assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
    const approved = results.find((r) => r.status === 200).body.data;
    assert.equal(approved.status, 'APPROVED');
    assert.equal(approved.correctionIds.length, 2);
    for (const id of approved.correctionIds) {
      const correction = await f.ok('get', `/corrections/${id}`);
      assert.equal(correction.type, 'ADD');
      assert.equal(correction.createdBy.id, approved.decidedBy.id);
      assert.equal(correction.reason, REASON);
    }
    assert.equal((await f.day(worker, day)).status, 'PRESENT');
    assert.equal(f.events('correction_request.approved').length, 1);
    const notified = async (who) =>
      (await f.call('get', '/notifications?pageSize=100', who))
        .filter((row) => row.entityId === request.id)
        .map((row) => row.type);
    assert.deepEqual(await notified(manager), ['correction_request.created']);
    assert.deepEqual(await notified(worker), ['correction_request.approved']);
    const changed = f.events('attendance.changed').filter((e) => e.data.correctionRequestId === request.id);
    assert.equal(changed.length, 1);
    assert.equal(changed[0].employeeId, worker.id);
    await f.call('post', `${R}/me`, worker, body(day), 409);
  });

  it('rolls back the whole approval when one punch fails', async () => {
    const day = f.ago(7);
    const request = await submit(worker, day);
    await f.ok('post', '/corrections/add', { employeeId: worker.id, punchedAt: f.zone.at(day, '17:00'), reason: REASON });
    await f.call('post', `${R}/${request.id}/approve`, hr, {}, 409);
    assert.equal((await f.call('get', `${R}/${request.id}`, hr)).status, 'PENDING');
    assert.equal((await f.ok('get', `/punches?employeeId=${worker.id}&from=${day}&to=${day}`)).length, 1);
    await f.call('post', `${R}/me/${request.id}/cancel`, worker);
  });

  it('caps pending requests and refuses inactive employees', async () => {
    const prisma = getRequiredPrisma();
    await prisma.correctionRequest.createMany({
      data: Array.from({ length: 10 }, (_, i) => ({
        companyId: f.companyId,
        employeeId: outsider.id,
        shiftDate: toDateOnly(f.ago(10 + i)),
        checkInAt: new Date(f.zone.at(f.ago(10 + i), '09:00')),
        reason: REASON,
        createdByUserId: outsider.userId,
      })),
    });
    const capped = await f.call('post', `${R}/me`, outsider, body(f.ago(8)), 409);
    assert.match(capped.message, /more than 10/);
    await prisma.correctionRequest.deleteMany({ where: { employeeId: outsider.id } });

    await prisma.employee.update({ where: { id: outsider.id }, data: { isActive: false } });
    await f.call('post', `${R}/me`, outsider, body(f.ago(8)), 409);
    await prisma.employee.update({ where: { id: outsider.id }, data: { isActive: true } });
  });

  it('blocks month close and respects closed months', async () => {
    const day = `${addDays(f.zone.today, -62).slice(0, 7)}-10`;
    const month = day.slice(0, 7);
    const request = await submit(worker, day);
    const detail = await f.ok('get', `/months/${month}`);
    assert.equal(detail.blockers.pendingCorrectionRequests.count, 1);
    assert.equal(detail.blockers.pendingCorrectionRequests.items[0].id, request.id);
    const blocked = await f.call('post', `/months/${month}/close`, null, {}, 409);
    assert.equal(blocked.details.blockers.pendingCorrectionRequests.count, 1);

    await f.call('post', `${R}/${request.id}/approve`, null, {});
    await f.call('post', `/months/${month}/close`, null, {});
    await f.call('post', `${R}/me`, worker, body(addDays(day, 1)), 409);
  });
});

describe('Self check-in', () => {
  let f;
  let worker;
  const IN = { action: 'CHECK_IN', source: 'WEB' };
  const OUT = { action: 'CHECK_OUT', source: 'MOBILE' };
  const backdate = (id, minutes) =>
    getRequiredPrisma().punch.update({ where: { id }, data: { punchedAt: new Date(Date.now() - minutes * MINUTE) } });

  before(async () => {
    await connectDatabase();
    f = await setup(12);
    worker = await f.person();
  });

  after(async () => {
    await f?.destroy();
    await disconnectDatabase();
  });

  it('is disabled by default and can be enabled in settings', async () => {
    assert.equal((await f.ok('get', '/settings')).attendanceSelfCheckInEnabled, false);
    await f.call('post', '/punches/me', worker, IN, 403);
    const today = await f.call('get', '/punches/me/today', worker);
    assert.equal(today.enabled, false);
    assert.equal(today.nextAction, null);
    assert.equal(today.blockedReason, 'DISABLED');
    await f.call('patch', '/settings', worker, { attendanceSelfCheckInEnabled: true }, 403);
    await f.call('patch', '/settings', null, { attendanceSelfCheckInEnabled: 'yes' }, 422);
    assert.equal((await f.ok('patch', '/settings', { attendanceSelfCheckInEnabled: true })).attendanceSelfCheckInEnabled, true);
  });

  it('rejects client times and self values on the admin endpoint', async () => {
    await f.call('post', '/punches/me', worker, { ...IN, punchedAt: new Date().toISOString() }, 422);
    await f.call('post', '/punches/me', worker, { ...IN, source: 'MANUAL' }, 422);
    await f.call('post', '/punches/me', null, IN, 404);
    const admin = { employeeCode: worker.employeeCode, punchedAt: f.zone.at(f.ago(2), '09:00') };
    await f.call('post', '/punches', null, { ...admin, method: 'SELF', source: 'SIMULATOR' }, 422);
    await f.call('post', '/punches', null, { ...admin, method: 'FACE', source: 'WEB' }, 422);
    await f.call('post', '/punches', null, { ...admin, method: 'FACE', source: 'MOBILE' }, 422);
  });

  it('respects a closed month', async () => {
    await f.setMonth(f.zone.today, 'CLOSED');
    assert.equal((await f.call('get', '/punches/me/today', worker)).blockedReason, 'MONTH_CLOSED');
    await f.call('post', '/punches/me', worker, IN, 409);
    await f.setMonth(f.zone.today, 'OPEN');
  });

  it('checks in once and checks out after the repeat window', async () => {
    let today = await f.call('get', '/punches/me/today', worker);
    assert.equal(today.state, 'NOT_CHECKED_IN');
    assert.equal(today.nextAction, 'CHECK_IN');
    assert.equal(today.shiftDate, f.zone.today);
    await f.call('post', '/punches/me', worker, OUT, 409);

    const started = Date.now();
    const results = await Promise.all([1, 2, 3].map(() => f.api('post', '/punches/me', worker.token).send(IN)));
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
    const punch = results.find((r) => r.status === 201).body.data;
    assert.equal(punch.method, 'SELF');
    assert.equal(punch.source, 'WEB');
    assert.equal(punch.recordedByUserId, worker.userId);
    assert.ok(Date.parse(punch.punchedAt) >= started - 1000);
    const [event] = f.events('attendance.changed');
    assert.equal(event.data.punchId, punch.id);
    assert.equal(event.entityId, (await f.day(worker, f.zone.today)).id);
    assert.equal(event.employeeId, worker.id);
    assert.equal(event.actorUserId, worker.userId);
    assert.equal((await f.day(worker, f.zone.today)).punchCount, 1);

    today = await f.call('get', '/punches/me/today', worker);
    assert.equal(today.state, 'CHECKED_IN');
    assert.equal(today.nextAction, 'CHECK_OUT');
    const early = await f.call('post', '/punches/me', worker, OUT, 409);
    assert.ok(early.details.availableAt);

    await backdate(punch.id, 30);
    const outs = await Promise.all([1, 2].map(() => f.api('post', '/punches/me', worker.token).send(OUT)));
    assert.deepEqual(outs.map((r) => r.status).sort(), [201, 409]);
    today = await f.call('get', '/punches/me/today', worker);
    assert.equal(today.state, 'CHECKED_OUT');
    assert.equal(today.nextAction, null);
    assert.equal(today.punches.length, 2);
  });

  it('lists own punches and publishes change events', async () => {
    const other = await f.employee();
    const day = f.ago(3);
    const adminPunch = await f.ok('post', '/punches', {
      employeeCode: other.employeeCode, punchedAt: f.zone.at(day, '09:00'), method: 'MANUAL', source: 'MANUAL',
    });
    assert.ok(f.events('attendance.changed').some((e) => e.data.punchId === adminPunch.id));
    const ignored = await f.ok('post', '/corrections/ignore', { punchId: adminPunch.id, reason: REASON });
    const restored = await f.ok('post', '/corrections/restore', { punchId: adminPunch.id, reason: REASON });
    const added = await f.ok('post', '/corrections/add', { employeeId: other.id, punchedAt: f.zone.at(day, '17:00'), reason: REASON });
    for (const c of [ignored, restored, added]) {
      assert.ok(f.events('attendance.changed').some((e) => e.data.correctionId === c.id && e.employeeId === other.id));
    }

    const response = await f.api('get', `/punches/me?pageSize=1&employeeId=${other.id}`, worker.token);
    assert.equal(response.status, 200);
    assert.equal(response.body.meta.total, 2);
    assert.equal(response.body.data[0].employeeId, worker.id);
    assert.equal((await f.ok('get', '/punches?method=SELF&source=MOBILE')).length, 1);

    const bulk = () => f.events('attendance.changed').filter((e) => e.employeeId === null);
    await f.calculate(day);
    assert.equal(bulk().length, 1);
    assert.equal(bulk()[0].companyId, f.companyId);
    await f.calculate(day);
    assert.equal(bulk().length, 1);

    const past = f.ago(4);
    await runWithTenantAsync({ companyId: f.companyId, timezone: f.zone.name, platformAdmin: false }, async () => {
      await attendanceModel.recalculateEmployee(other.id, past, past, new Date(f.zone.at(past, '12:00')));
      await attendanceService.finalizeEndedShifts();
    });
    assert.equal(bulk().length, 2);
  });
});

describe('Self-service on night shifts', () => {
  let f;
  let worker;

  before(async () => {
    await connectDatabase();
    f = await setup(3, { startTime: '22:00', endTime: '06:00', crossesMidnight: true });
    await f.ok('patch', '/settings', { attendanceSelfCheckInEnabled: true });
    worker = await f.person();
  });

  after(async () => {
    await f?.destroy();
    await disconnectDatabase();
  });

  it('checks out against the shift that started yesterday', async () => {
    const yesterday = f.ago(1);
    await f.ok('post', '/punches', {
      employeeCode: worker.employeeCode, punchedAt: f.zone.at(yesterday, '22:00'), method: 'FACE', source: 'SIMULATOR',
    });
    const today = await f.call('get', '/punches/me/today', worker);
    assert.equal(today.shiftDate, yesterday);
    assert.equal(today.state, 'CHECKED_IN');
    await f.call('post', '/punches/me', worker, { action: 'CHECK_IN', source: 'WEB' }, 409);
    const out = await f.call('post', '/punches/me', worker, { action: 'CHECK_OUT', source: 'WEB' }, 201);
    assert.equal(out.shiftDate, yesterday);
    assert.equal(out.officeDate, f.zone.today);
  });

  it('accepts a correction check-out on the next calendar day', async () => {
    const day = f.ago(3);
    const request = await f.call('post', `${R}/me`, worker, {
      shiftDate: day,
      checkInAt: f.zone.at(day, '22:00'),
      checkOutAt: f.zone.at(f.ago(2), '06:00'),
      reason: REASON,
    }, 201);
    await f.call('post', `${R}/${request.id}/approve`, null, {});
    assert.equal((await f.day(worker, day)).status, 'PRESENT');
  });
});
