process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { createCompanyFixture } = require('../helpers/company');

const app = createApp();
const DAY = '2026-04-06';
const RANGE = `from=${DAY}&to=${DAY}`;
let f;
let manager;
let hr;
let unlinked;
const people = {};

const ownerOf = (row) => row.employeeId || row.employee?.id || row.id;
const ids = (rows) => [...new Set(rows.map(ownerOf))].sort();

describe('Manager team access', () => {
  before(async () => {
    await connectDatabase();
    f = await createCompanyFixture(app);
    manager = await f.user('MANAGER');
    hr = await f.user('HR');
    unlinked = await f.user('MANAGER');
    people.self = await f.employee({ login: manager, balance: 5 });
    people.report = await f.employee({ managerId: people.self.id, balance: 5 });
    people.other = await f.employee({ balance: 5 });
    for (const person of Object.values(people)) {
      person.punch = await f.punch(person, DAY, '09:30');
      person.correction = await f.ok('post', '/corrections/add', {
        employeeId: person.id,
        punchedAt: `${DAY}T18:30:00+05:30`,
        reason: 'Missed checkout',
      });
      person.day = await f.day(person, DAY);
      person.leave = await f.leave(person, '2026-04-08');
    }
  });

  after(async () => {
    await f?.destroy();
    await disconnectDatabase();
  });

  const lists = [
    '/employees',
    `/attendance?${RANGE}`,
    '/attendance/summary?month=2026-04',
    `/punches?${RANGE}`,
    `/corrections?${RANGE}`,
    '/leaves',
    '/shifts/assignments',
  ];
  const details = (person) => [
    `/employees/${person.id}`,
    `/attendance/${person.day.id}`,
    `/punches/${person.punch.id}`,
    `/corrections/${person.correction.id}`,
    `/leaves/${person.leave.id}`,
    `/leaves/balances?employeeId=${person.id}&year=2026`,
    `/shifts/assignments/current/${person.id}?date=${DAY}`,
  ];

  it('lists only the manager and direct reports', async () => {
    const team = [people.self.id, people.report.id].sort();
    const everyone = [...team, people.other.id].sort();
    for (const path of lists) {
      const scoped = await f.api('get', path, manager.token);
      assert.equal(scoped.status, 200, `${path}: ${JSON.stringify(scoped.body)}`);
      assert.deepEqual(ids(scoped.body.data), team, path);
      const full = await f.api('get', path, hr.token);
      assert.deepEqual(ids(full.body.data), everyone, path);
    }
  });

  it('cannot widen the scope with filters', async () => {
    const other = people.other.id;
    const dept = f.department.id;
    for (const path of [
      `/attendance?${RANGE}&employeeId=${other}`,
      `/attendance/summary?month=2026-04&employeeId=${other}`,
      `/punches?${RANGE}&employeeId=${other}`,
      `/corrections?${RANGE}&employeeId=${other}`,
      `/leaves?employeeId=${other}`,
      `/shifts/assignments?employeeId=${other}`,
    ]) {
      const response = await f.api('get', path, manager.token);
      assert.equal(response.status, 200, path);
      assert.equal(response.body.data.length, 0, path);
    }
    for (const path of [`/employees?departmentId=${dept}`, `/attendance?${RANGE}&departmentId=${dept}`, `/leaves?departmentId=${dept}&from=2026-04-01`]) {
      const response = await f.api('get', path, manager.token);
      assert.equal(response.status, 200, path);
      assert.ok(!ids(response.body.data).includes(other), path);
      assert.equal(response.body.data.length, 2, path);
    }
  });

  it('opens team records and hides everyone else', async () => {
    for (const path of [...details(people.self), ...details(people.report)]) {
      assert.equal((await f.api('get', path, manager.token)).status, 200, path);
    }
    for (const path of details(people.other)) {
      assert.equal((await f.api('get', path, manager.token)).status, 404, path);
      assert.equal((await f.api('get', path, hr.token)).status, 200, path);
    }
  });

  it('keeps shared company lists visible', async () => {
    for (const path of ['/organization/departments', '/organization/designations', '/shifts', '/leaves/types']) {
      assert.equal((await f.api('get', path, manager.token)).status, 200, path);
    }
  });

  it('shows nothing to a manager without an employee record', async () => {
    for (const path of lists) {
      const response = await f.api('get', path, unlinked.token);
      assert.equal(response.status, 200, path);
      assert.equal(response.body.data.length, 0, path);
    }
    assert.equal((await f.api('get', `/employees/${people.report.id}`, unlinked.token)).status, 404);
  });

  it('decides leave only inside the team', async () => {
    assert.equal((await f.api('post', `/leaves/${people.other.leave.id}/approve`, manager.token).send({})).status, 404);
    assert.equal((await f.api('post', `/leaves/${people.self.leave.id}/approve`, manager.token).send({})).status, 403);
    assert.equal((await f.api('post', `/leaves/${people.report.leave.id}/approve`, manager.token).send({})).status, 200);
  });

  it('follows reporting changes immediately', async () => {
    await getRequiredPrisma().employee.update({ where: { id: people.report.id }, data: { reportingManagerId: null } });
    assert.equal((await f.api('get', `/employees/${people.report.id}`, manager.token)).status, 404);
    assert.equal((await f.api('get', `/leaves/${people.report.leave.id}`, manager.token)).status, 404);
  });
});
