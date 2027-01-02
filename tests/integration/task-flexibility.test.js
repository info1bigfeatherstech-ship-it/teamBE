process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { createCompanyFixture } = require('../helpers/company');

const app = createApp();
let fx;
let manager;
let otherManager;
let lonelyManager;
let lead;
let leadTwo;
let one;
let two;
let three;
let outsider;

async function person(role, managerId) {
  const account = role ? await fx.user(role) : undefined;
  const record = await fx.employee({ managerId, login: account });
  return { id: record.id, token: account?.token };
}

async function call(who, method, path, body, status = method === 'post' ? 201 : 200) {
  const req = fx.api(method, `/tasks${path}`, who.token);
  const res = await (body === undefined ? req : req.send(body));
  assert.equal(res.status, status, `${method} ${path}: ${JSON.stringify(res.body)}`);
  return res.body.data;
}

const ids = (list) => list.map((row) => row.id).sort();
const assigned = (task) => ids(task.assignees.map((row) => row.employee));
const leadOf = (project, who) => project.members.find((row) => row.employee.id === who.id).lead?.id ?? null;
const admin = () => ({ token: fx.admin });

describe('Optional project and optional team lead', () => {
  before(async () => {
    await connectDatabase();
    fx = await createCompanyFixture(app);
    manager = await person('MANAGER');
    otherManager = await person('MANAGER');
    lonelyManager = await person('MANAGER');
    lead = await person('TEAM_LEAD', manager.id);
    leadTwo = await person('TEAM_LEAD', manager.id);
    one = await person('EMPLOYEE', manager.id);
    two = await person(null, manager.id);
    three = await person(null, manager.id);
    outsider = await person(null, otherManager.id);
  });

  after(async () => {
    if (fx) await fx.destroy();
    await disconnectDatabase();
  });

  describe('tasks without a project', () => {
    let task;

    it('lets a manager assign one, several, or all direct reports', async () => {
      task = await call(manager, 'post', '', { title: 'One report', assigneeIds: [one.id] });
      assert.equal(task.project, null);
      assert.equal(task.assignScope, 'USERS');
      assert.deepEqual(assigned(task), ids([one]));

      const many = await call(manager, 'post', '', {
        title: 'Two reports', projectId: null, assignScope: 'USERS', assigneeIds: [one.id, two.id],
      });
      assert.deepEqual(assigned(many), ids([one, two]));

      const all = await call(manager, 'post', '', { title: 'All reports', assignScope: 'TEAM' });
      assert.equal(all.assignScope, 'TEAM');
      assert.deepEqual(assigned(all), ids([lead, leadTwo, one, two, three]));
    });

    it('blocks people outside the manager team and invalid input', async () => {
      await call(manager, 'post', '', { title: 'Outside', assigneeIds: [one.id, outsider.id] }, 403);
      await call(manager, 'post', '', { title: 'Other manager', assigneeIds: [otherManager.id] }, 403);
      await call(manager, 'post', '', { title: 'Missing', assigneeIds: [crypto.randomUUID()] }, 404);
      await call(manager, 'post', '', { title: 'Mixed', assignScope: 'TEAM', assigneeIds: [one.id] }, 422);
      await call(manager, 'post', '', { title: 'Dept', assignScope: 'DEPARTMENT', departmentId: fx.department.id }, 403);
      await call(lonelyManager, 'post', '', { title: 'Nobody', assignScope: 'TEAM' }, 409);
    });

    it('keeps team leads, employees, and admin rules', async () => {
      await call(lead, 'post', '', { title: 'Lead general', assigneeIds: [one.id] }, 422);
      await call(lead, 'post', '', { title: 'Lead team', assignScope: 'TEAM' }, 422);
      await call(one, 'post', '', { title: 'Employee general', assigneeIds: [two.id] }, 403);
      await call(one, 'post', '', { title: 'Employee team', assignScope: 'TEAM' }, 403);
      await call(admin(), 'post', '', { title: 'Admin team', assignScope: 'TEAM' }, 422);
      await call(lead, 'post', '', { title: 'Lead personal' });

      const hr = await fx.user('HR');
      const general = await call(hr, 'post', '', { title: 'HR general', assigneeIds: [one.id, outsider.id] });
      await call(manager, 'get', `/${general.id}`, undefined, 404);
    });

    it('skips inactive reports', async () => {
      const prisma = getRequiredPrisma();
      await prisma.employee.update({ where: { id: three.id }, data: { isActive: false } });
      try {
        await call(manager, 'post', '', { title: 'Inactive', assigneeIds: [three.id] }, 409);
        const all = await call(manager, 'post', '', { title: 'Active only', assignScope: 'TEAM' });
        assert.deepEqual(assigned(all), ids([lead, leadTwo, one, two]));
        assert.deepEqual(ids(await call(manager, 'get', '/assignees')), ids([manager, lead, leadTwo, one, two]));
      } finally {
        await prisma.employee.update({ where: { id: three.id }, data: { isActive: true } });
      }
    });

    it('lists only assignable people and keeps visibility unchanged', async () => {
      assert.deepEqual(ids(await call(manager, 'get', '/assignees')), ids([manager, lead, leadTwo, one, two, three]));
      assert.deepEqual(ids(await call(lead, 'get', '/assignees')), ids([lead]));
      await call(one, 'get', `/${task.id}`);
      await call(otherManager, 'get', `/${task.id}`, undefined, 404);
      await call(lead, 'get', `/${task.id}`, undefined, 404);
      const team = await call(manager, 'get', '/team');
      assert.ok(team.some((row) => row.id === task.id));
    });

    it('applies the same rule when editing and adding assignees', async () => {
      await call(manager, 'patch', `/${task.id}`, { title: 'Renamed', projectId: null });
      await call(manager, 'post', `/${task.id}/assignees`, { employeeId: outsider.id }, 403);
      await call(manager, 'post', `/${task.id}/assignees`, { employeeId: one.id }, 409);
      const results = await Promise.all([two, three].map((who) =>
        fx.api('post', `/tasks/${task.id}/assignees`, manager.token).send({ employeeId: who.id })));
      assert.deepEqual(results.map((res) => res.status), [200, 200]);
      await call(one, 'patch', `/${task.id}/progress`, { progressPercent: 50 });

      const personal = await call(manager, 'post', '', { title: 'Starts personal' });
      const shared = await call(manager, 'post', `/${personal.id}/assignees`, { employeeId: one.id }, 200);
      assert.equal(shared.assignScope, 'USERS');
    });

    it('never removes the last assignee under concurrent requests', async () => {
      const pair = await call(manager, 'post', '', { title: 'Pair', assigneeIds: [one.id, two.id] });
      const results = await Promise.all([one, two].map((who) =>
        fx.api('delete', `/tasks/${pair.id}/assignees/${who.id}`, manager.token)));
      assert.deepEqual(results.map((res) => res.status).sort(), [200, 409]);
    });
  });

  describe('project members without a team lead', () => {
    let base;
    let projectId;

    it('adds members directly under the manager', async () => {
      projectId = (await call(manager, 'post', '/projects', { name: 'Flexible' })).id;
      base = `/projects/${projectId}`;
      await call(manager, 'post', `${base}/members`, { employeeId: outsider.id }, 409);
      await call(manager, 'post', `${base}/members`, { employeeId: manager.id }, 409);
      await call(manager, 'post', `${base}/members`, { employeeId: one.id, leadEmployeeId: 'bad' }, 422);
      await call(otherManager, 'post', `${base}/members`, { employeeId: one.id }, 404);

      await call(manager, 'post', `${base}/members`, { employeeId: one.id });
      const project = await call(manager, 'post', `${base}/members`, { employeeIds: [two.id, three.id], leadEmployeeId: null });
      assert.equal(project.members.length, 3);
      assert.ok(project.members.every((row) => row.lead === null));
      await call(one, 'get', base);

      const all = await call(manager, 'post', '', { title: 'Project team', projectId, assignScope: 'TEAM' });
      assert.deepEqual(assigned(all), ids([one, two, three]));
    });

    it('moves members under a lead and back', async () => {
      await call(manager, 'post', `${base}/leads`, { employeeId: lead.id });
      await call(manager, 'post', '', { title: 'Empty lead team', projectId, assignScope: 'TEAM' });
      await call(lead, 'post', '', { title: 'Empty lead team', projectId, assignScope: 'TEAM' }, 409);

      await call(manager, 'patch', `${base}/members/${one.id}`, {}, 422);
      await call(manager, 'patch', `${base}/members/${one.id}`, { leadEmployeeId: leadTwo.id }, 404);
      await call(manager, 'patch', `${base}/members/${one.id}`, { leadEmployeeId: lead.id });
      let project = await call(manager, 'patch', `${base}/members/${two.id}`, { leadEmployeeId: lead.id });
      assert.equal(leadOf(project, one), lead.id);
      assert.equal(leadOf(project, three), null);

      const leadTask = await call(lead, 'post', '', { title: 'Lead team', projectId, assignScope: 'TEAM' });
      assert.deepEqual(assigned(leadTask), ids([one, two]));
      await call(lead, 'post', '', { title: 'Not mine', projectId, assigneeIds: [three.id] }, 403);
      await call(lead, 'patch', `/${leadTask.id}`, { projectId: null }, 409);
      await call(manager, 'patch', `/${leadTask.id}`, { projectId: null }, 403);

      project = await call(manager, 'patch', `${base}/members/${two.id}`, { leadEmployeeId: null });
      assert.equal(leadOf(project, two), null);
      await call(lead, 'post', '', { title: 'Moved away', projectId, assigneeIds: [two.id] }, 403);
    });

    it('moves a manager task between general and project work', async () => {
      const task = await call(manager, 'post', '', { title: 'Movable', assigneeIds: [one.id] });
      assert.equal((await call(manager, 'patch', `/${task.id}`, { projectId })).project.id, projectId);
      assert.equal((await call(manager, 'patch', `/${task.id}`, { projectId: null })).project, null);
      const other = await call(manager, 'post', '', { title: 'Not on team', assigneeIds: [leadTwo.id] });
      await call(manager, 'patch', `/${other.id}`, { projectId }, 409);
    });

    it('moves members to the manager when their lead is removed', async () => {
      const project = await call(manager, 'delete', `${base}/leads/${lead.id}`);
      assert.equal(project.leads.length, 0);
      assert.equal(project.members.length, 3);
      assert.ok(project.members.every((row) => row.lead === null));
      await call(manager, 'delete', `${base}/leads/${lead.id}`, undefined, 404);
    });

    it('keeps the team consistent under concurrent changes', async () => {
      await call(manager, 'post', `${base}/leads`, { employeeId: lead.id });
      const [moved, removed] = await Promise.all([
        fx.api('patch', `/tasks${base}/members/${one.id}`, manager.token).send({ leadEmployeeId: lead.id }),
        fx.api('delete', `/tasks${base}/leads/${lead.id}`, manager.token),
      ]);
      assert.equal(removed.status, 200);
      assert.ok([200, 404].includes(moved.status));
      assert.equal(leadOf(await call(manager, 'get', base), one), null);

      const race = await Promise.all([
        fx.api('post', `/tasks${base}/leads`, manager.token).send({ employeeId: leadTwo.id }),
        fx.api('post', `/tasks${base}/members`, manager.token).send({ employeeId: leadTwo.id }),
      ]);
      assert.deepEqual(race.map((res) => res.status).sort(), [201, 409]);
    });
  });
});
