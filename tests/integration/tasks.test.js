process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const { loginAsAdmin, loginAsPlatformAdmin, login, loginAsRole, authHeader } = require('../helpers/auth');
const { hashPassword } = require('../../src/common/security/password');

const app = createApp();
const RUN = `T${Date.now()}`;
const PASSWORD = 'TaskUser@123';
const tokens = {};
const users = {};
const people = {};
let department;
let otherDepartment;
let designation;
let project;

async function create(path, body, token = tokens.ADMIN) {
  const response = await request(app).post(`/api/v1${path}`).set(authHeader(token)).send(body);
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data;
}

async function makeLogin(employee, roleCode) {
  const prisma = getRequiredPrisma();
  const role = await prisma.role.findUnique({ where: { code: roleCode } });
  const user = await prisma.user.create({
    data: {
      companyId: employee.companyId,
      email: employee.email,
      passwordHash: await hashPassword(PASSWORD),
      firstName: employee.firstName,
      lastName: employee.lastName,
      roleId: role.id,
    },
  });
  await prisma.employee.update({ where: { id: employee.id }, data: { userId: user.id } });
  const session = await login(app, user.email, PASSWORD);
  assert.equal(session.status, 200, JSON.stringify(session.body));
  return { user, token: session.body.data.accessToken };
}

describe('Tasks API', () => {
  before(async () => {
    await connectDatabase();
    tokens.ADMIN = (await loginAsAdmin(app)).accessToken;
    tokens.HR = (await loginAsRole(app, 'HR')).accessToken;
    users.HR = true;

    department = await create('/organization/departments', { name: `Task Dept ${RUN}`, code: `${RUN}_DEPT` });
    otherDepartment = await create('/organization/departments', { name: `Other Dept ${RUN}`, code: `${RUN}_OTH` });
    designation = await create('/organization/designations', { name: `Task Role ${RUN}`, code: `${RUN}_DES` });

    const makeEmployee = (suffix, extra = {}) =>
      create('/employees', {
        employeeCode: `${RUN}-${suffix}`,
        firstName: suffix,
        lastName: 'Worker',
        email: `${suffix}.${RUN}@teamcentro.local`.toLowerCase(),
        departmentId: extra.departmentId || department.id,
        designationId: designation.id,
        dateOfJoining: '2026-04-01',
        employmentType: 'FULL_TIME',
        reportingManagerId: extra.reportingManagerId,
      });

    people.manager = await makeEmployee('MGR');
    people.otherManager = await makeEmployee('OMGR');
    people.lead = await makeEmployee('TL', { reportingManagerId: people.manager.id });
    people.member = await makeEmployee('MEM', { reportingManagerId: people.manager.id });
    people.peer = await makeEmployee('PEER', { reportingManagerId: people.manager.id });
    people.outsider = await makeEmployee('OUT', {
      departmentId: otherDepartment.id,
      reportingManagerId: people.otherManager.id,
    });

    const prisma = getRequiredPrisma();
    people.manager.companyId = (await prisma.employee.findUnique({ where: { id: people.manager.id } })).companyId;
    for (const key of Object.keys(people)) {
      people[key].companyId = people.manager.companyId;
    }

    const managerLogin = await makeLogin(people.manager, 'MANAGER');
    const otherManagerLogin = await makeLogin(people.otherManager, 'MANAGER');
    const leadLogin = await makeLogin(people.lead, 'TEAM_LEAD');
    const memberLogin = await makeLogin(people.member, 'EMPLOYEE');
    tokens.MANAGER = managerLogin.token;
    tokens.OTHER_MANAGER = otherManagerLogin.token;
    tokens.TEAM_LEAD = leadLogin.token;
    tokens.EMPLOYEE = memberLogin.token;
    users.MANAGER = managerLogin.user;
    users.OTHER_MANAGER = otherManagerLogin.user;
    users.TEAM_LEAD = leadLogin.user;
    users.EMPLOYEE = memberLogin.user;
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    const own = { employee: { employeeCode: { startsWith: RUN } } };
    const tasks = await prisma.task.findMany({
      where: { createdByEmployee: { employeeCode: { startsWith: RUN } } },
      select: { id: true },
    });
    const adminTasks = await prisma.task.findMany({
      where: { title: { contains: RUN } },
      select: { id: true },
    });
    const taskIds = [...new Set([...tasks, ...adminTasks].map((row) => row.id))];
    await prisma.taskActivity.deleteMany({ where: { taskId: { in: taskIds } } });
    await prisma.taskProof.deleteMany({ where: { taskId: { in: taskIds } } });
    await prisma.taskComment.deleteMany({ where: { taskId: { in: taskIds } } });
    await prisma.taskChecklistItem.deleteMany({ where: { taskId: { in: taskIds } } });
    await prisma.taskAssignee.deleteMany({ where: { taskId: { in: taskIds } } });
    await prisma.task.deleteMany({ where: { id: { in: taskIds } } });
    const projects = await prisma.taskProject.findMany({
      where: { name: { contains: RUN } },
      select: { id: true },
    });
    const projectIds = projects.map((row) => row.id);
    await prisma.taskProjectMember.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.taskProjectLead.deleteMany({ where: { projectId: { in: projectIds } } });
    await prisma.taskProject.deleteMany({ where: { id: { in: projectIds } } });
    await prisma.employee.updateMany({
      where: { employeeCode: { startsWith: RUN } },
      data: { userId: null, reportingManagerId: null },
    });
    await prisma.employee.deleteMany({ where: { employeeCode: { startsWith: RUN } } });
    await prisma.department.deleteMany({ where: { code: { startsWith: RUN } } });
    await prisma.designation.deleteMany({ where: { code: { startsWith: RUN } } });
    const leftoverUsers = [users.MANAGER, users.OTHER_MANAGER, users.TEAM_LEAD, users.EMPLOYEE]
      .filter(Boolean)
      .map((user) => user.id);
    const hrUsers = await prisma.user.findMany({
      where: { email: { startsWith: 'hr.' }, firstName: 'Role', lastName: 'Tester' },
      select: { id: true },
    });
    await prisma.user.deleteMany({ where: { id: { in: [...leftoverUsers, ...hrUsers.map((row) => row.id)] } } });
    await disconnectDatabase();
  });

  it('exposes a public status route and blocks platform admin', async () => {
    assert.equal((await request(app).get('/api/v1/tasks/status')).status, 200);
    assert.equal((await request(app).get('/api/v1/tasks')).status, 401);
    const platform = await loginAsPlatformAdmin(app);
    assert.equal((await request(app).get('/api/v1/tasks').set(authHeader(platform.accessToken))).status, 403);
  });

  it('lets an employee create only a personal task', async () => {
    const personal = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(tokens.EMPLOYEE))
      .send({ title: `${RUN} personal notes`, assignScope: 'PERSONAL' });
    assert.equal(personal.status, 201, JSON.stringify(personal.body));
    assert.equal(personal.body.data.assignees.length, 1);
    assert.equal(personal.body.data.assignees[0].employee.id, people.member.id);

    const blocked = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(tokens.EMPLOYEE))
      .send({
        title: `${RUN} cannot assign peer`,
        assignScope: 'USERS',
        assigneeIds: [people.peer.id],
      });
    assert.equal(blocked.status, 403);
  });

  it('lets a team lead assign project members and hides that task from another manager', async () => {
    project = await create('/tasks/projects', { name: `${RUN} Demo`, description: 'Client work' }, tokens.MANAGER);
    assert.equal(project.manager.id, people.manager.id);

    const leadAdded = await request(app)
      .post(`/api/v1/tasks/projects/${project.id}/leads`)
      .set(authHeader(tokens.MANAGER))
      .send({ employeeId: people.lead.id });
    assert.equal(leadAdded.status, 201, JSON.stringify(leadAdded.body));

    const memberAdded = await request(app)
      .post(`/api/v1/tasks/projects/${project.id}/members`)
      .set(authHeader(tokens.MANAGER))
      .send({ employeeId: people.member.id, leadEmployeeId: people.lead.id });
    assert.equal(memberAdded.status, 201, JSON.stringify(memberAdded.body));

    const peerAdded = await request(app)
      .post(`/api/v1/tasks/projects/${project.id}/members`)
      .set(authHeader(tokens.MANAGER))
      .send({ employeeId: people.peer.id, leadEmployeeId: people.lead.id });
    assert.equal(peerAdded.status, 201, JSON.stringify(peerAdded.body));

    const created = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(tokens.TEAM_LEAD))
      .send({
        title: `${RUN} lead task`,
        projectId: project.id,
        assignScope: 'USERS',
        assigneeIds: [people.member.id, people.peer.id],
        dueDate: '2026-12-31',
      });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    people.leadTaskId = created.body.data.id;

    const outsider = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(tokens.TEAM_LEAD))
      .send({
        title: `${RUN} outside team`,
        projectId: project.id,
        assignScope: 'USERS',
        assigneeIds: [people.outsider.id],
      });
    assert.equal(outsider.status, 403);

    const managerView = await request(app)
      .get(`/api/v1/tasks/${created.body.data.id}`)
      .set(authHeader(tokens.MANAGER));
    assert.equal(managerView.status, 200, JSON.stringify(managerView.body));

    const otherView = await request(app)
      .get(`/api/v1/tasks/${created.body.data.id}`)
      .set(authHeader(tokens.OTHER_MANAGER));
    assert.equal(otherView.status, 404);

    const otherProject = await request(app)
      .get(`/api/v1/tasks/projects/${project.id}`)
      .set(authHeader(tokens.OTHER_MANAGER));
    assert.equal(otherProject.status, 404);

    const hrView = await request(app).get(`/api/v1/tasks/${created.body.data.id}`).set(authHeader(tokens.HR));
    assert.equal(hrView.status, 200);
  });

  it('lets a manager assign a team lead and members on one task with per-person progress', async () => {
    const created = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(tokens.MANAGER))
      .send({
        title: `${RUN} client demo`,
        projectId: project.id,
        assignScope: 'USERS',
        assigneeIds: [people.lead.id, people.member.id, people.peer.id],
        priority: 'HIGH',
      });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    people.managerTaskId = created.body.data.id;
    assert.equal(created.body.data.assignees.length, 3);

    const progress = await request(app)
      .patch(`/api/v1/tasks/${created.body.data.id}/progress`)
      .set(authHeader(tokens.EMPLOYEE))
      .send({ status: 'IN_PROGRESS', progressPercent: 40 });
    assert.equal(progress.status, 200, JSON.stringify(progress.body));
    const mine = progress.body.data.assignees.find((row) => row.employee.id === people.member.id);
    assert.equal(mine.progressPercent, 40);
    assert.equal(progress.body.data.status, 'IN_PROGRESS');

    const proofTooSoon = await request(app)
      .post(`/api/v1/tasks/${people.leadTaskId}/proofs`)
      .set(authHeader(tokens.EMPLOYEE))
      .send({ url: 'https://drive.google.com/file/d/demo' });
    assert.equal(proofTooSoon.status, 409);

    const proof = await request(app)
      .post(`/api/v1/tasks/${created.body.data.id}/proofs`)
      .set(authHeader(tokens.EMPLOYEE))
      .send({ url: 'https://drive.google.com/file/d/demo', label: 'Draft deck' });
    assert.equal(proof.status, 201, JSON.stringify(proof.body));

    const badProof = await request(app)
      .post(`/api/v1/tasks/${created.body.data.id}/proofs`)
      .set(authHeader(tokens.EMPLOYEE))
      .send({ url: 'javascript:alert(1)' });
    assert.equal(badProof.status, 422);
  });

  it('keeps department assign with ADMIN and HR only', async () => {
    const blocked = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(tokens.MANAGER))
      .send({
        title: `${RUN} dept by manager`,
        assignScope: 'DEPARTMENT',
        departmentId: department.id,
      });
    assert.equal(blocked.status, 403);

    const created = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(tokens.ADMIN))
      .send({
        title: `${RUN} dept by admin`,
        assignScope: 'DEPARTMENT',
        departmentId: department.id,
      });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    assert.ok(created.body.data.assignees.length >= 4);
  });

  it('supports checklist, comments, blocked status, and team lead leave denial', async () => {
    const item = await request(app)
      .post(`/api/v1/tasks/${people.managerTaskId}/checklist`)
      .set(authHeader(tokens.EMPLOYEE))
      .send({ title: 'Collect numbers' });
    assert.equal(item.status, 201, JSON.stringify(item.body));
    const itemId = item.body.data.checklistItems[0].id;

    const ticked = await request(app)
      .patch(`/api/v1/tasks/${people.managerTaskId}/checklist/${itemId}`)
      .set(authHeader(tokens.EMPLOYEE))
      .send({ isDone: true });
    assert.equal(ticked.status, 200);
    assert.equal(ticked.body.data.checklistItems[0].isDone, true);

    const comment = await request(app)
      .post(`/api/v1/tasks/${people.managerTaskId}/comments`)
      .set(authHeader(tokens.TEAM_LEAD))
      .send({ body: 'Need the latest figures today' });
    assert.equal(comment.status, 201, JSON.stringify(comment.body));

    const blocked = await request(app)
      .patch(`/api/v1/tasks/${people.managerTaskId}/progress`)
      .set(authHeader(tokens.EMPLOYEE))
      .send({ status: 'BLOCKED', progressPercent: 40 });
    assert.equal(blocked.status, 200);
    assert.equal(blocked.body.data.status, 'BLOCKED');

    const leave = await request(app)
      .post('/api/v1/leaves/00000000-0000-4000-8000-000000000000/approve')
      .set(authHeader(tokens.TEAM_LEAD))
      .send({ note: 'Trying to approve' });
    assert.equal(leave.status, 403);

    assert.equal((await request(app).get('/api/v1/leaves').set(authHeader(tokens.TEAM_LEAD))).status, 403);
    assert.equal((await request(app).get('/api/v1/employees').set(authHeader(tokens.TEAM_LEAD))).status, 403);
    assert.equal((await request(app).get('/api/v1/attendance/me').set(authHeader(tokens.TEAM_LEAD))).status, 200);
    assert.equal((await request(app).get('/api/v1/leaves/me').set(authHeader(tokens.TEAM_LEAD))).status, 200);
    assert.equal((await request(app).get('/api/v1/settings').set(authHeader(tokens.TEAM_LEAD))).status, 200);

    const projectByEmployee = await request(app)
      .post('/api/v1/tasks/projects')
      .set(authHeader(tokens.EMPLOYEE))
      .send({ name: `${RUN} employee project` });
    assert.equal(projectByEmployee.status, 403);

    const projectByLead = await request(app)
      .post('/api/v1/tasks/projects')
      .set(authHeader(tokens.TEAM_LEAD))
      .send({ name: `${RUN} lead project` });
    assert.equal(projectByLead.status, 403);
  });

  it('keeps project membership on the project manager and rejects the wrong roles', async () => {
    const asEmployeeLead = await request(app)
      .post(`/api/v1/tasks/projects/${project.id}/leads`)
      .set(authHeader(tokens.MANAGER))
      .send({ employeeId: people.member.id });
    assert.equal(asEmployeeLead.status, 409);

    const outsiderMember = await request(app)
      .post(`/api/v1/tasks/projects/${project.id}/members`)
      .set(authHeader(tokens.MANAGER))
      .send({ employeeId: people.outsider.id, leadEmployeeId: people.lead.id });
    assert.equal(outsiderMember.status, 409);

    const teamWithoutProject = await request(app)
      .post('/api/v1/tasks')
      .set(authHeader(tokens.TEAM_LEAD))
      .send({ title: `${RUN} team without project`, assignScope: 'TEAM' });
    assert.equal(teamWithoutProject.status, 422);

    const assignees = await request(app)
      .get('/api/v1/tasks/assignees')
      .query({ projectId: project.id })
      .set(authHeader(tokens.TEAM_LEAD));
    assert.equal(assignees.status, 200, JSON.stringify(assignees.body));
    const assigneeIds = assignees.body.data.map((row) => row.id).sort();
    assert.deepEqual(assigneeIds, [people.lead.id, people.member.id, people.peer.id].sort());
  });

  it('adds several members under one team lead in a single request', async () => {
    const extraOne = await create('/employees', {
      employeeCode: `${RUN}-BLK1`,
      firstName: 'Bulk',
      lastName: 'One',
      email: `blk1.${RUN}@teamcentro.local`.toLowerCase(),
      departmentId: department.id,
      designationId: designation.id,
      dateOfJoining: '2026-04-01',
      employmentType: 'FULL_TIME',
      reportingManagerId: people.manager.id,
    });
    const extraTwo = await create('/employees', {
      employeeCode: `${RUN}-BLK2`,
      firstName: 'Bulk',
      lastName: 'Two',
      email: `blk2.${RUN}@teamcentro.local`.toLowerCase(),
      departmentId: department.id,
      designationId: designation.id,
      dateOfJoining: '2026-04-01',
      employmentType: 'FULL_TIME',
      reportingManagerId: people.manager.id,
    });

    const added = await request(app)
      .post(`/api/v1/tasks/projects/${project.id}/members`)
      .set(authHeader(tokens.MANAGER))
      .send({ employeeIds: [extraOne.id, extraTwo.id], leadEmployeeId: people.lead.id });
    assert.equal(added.status, 201, JSON.stringify(added.body));
    const addedRows = added.body.data.members.filter((row) => [extraOne.id, extraTwo.id].includes(row.employee.id));
    assert.equal(addedRows.length, 2);
    assert.ok(addedRows.every((row) => row.lead.id === people.lead.id));

    const bothFields = await request(app)
      .post(`/api/v1/tasks/projects/${project.id}/members`)
      .set(authHeader(tokens.MANAGER))
      .send({ employeeId: extraOne.id, employeeIds: [extraTwo.id], leadEmployeeId: people.lead.id });
    assert.equal(bothFields.status, 422);

    const partial = await request(app)
      .post(`/api/v1/tasks/projects/${project.id}/members`)
      .set(authHeader(tokens.MANAGER))
      .send({ employeeIds: [extraOne.id, people.outsider.id], leadEmployeeId: people.lead.id });
    assert.equal(partial.status, 409);

    const afterPartial = await request(app)
      .get(`/api/v1/tasks/projects/${project.id}`)
      .set(authHeader(tokens.MANAGER));
    assert.equal(afterPartial.status, 200, JSON.stringify(afterPartial.body));
    const outsiderOnTeam = afterPartial.body.data.members.some((row) => row.employee.id === people.outsider.id);
    assert.equal(outsiderOnTeam, false);
  });

  it('hides another company task id', async () => {
    const platform = await loginAsPlatformAdmin(app);
    const code = `C${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const email = `admin.${code.toLowerCase()}@example.local`;
    const company = await request(app)
      .post('/api/v1/companies')
      .set(authHeader(platform.accessToken))
      .send({
        name: `Task Isolation ${code}`,
        code,
        admin: { email, firstName: 'Iso', lastName: 'Admin', password: 'CompanyAdmin@123' },
      });
    assert.equal(company.status, 201, JSON.stringify(company.body));
    const prisma = getRequiredPrisma();
    const adminUser = await prisma.user.findFirst({
      where: { email, companyId: company.body.data.company.id },
    });
    await prisma.user.update({
      where: { id: adminUser.id },
      data: { mustChangePassword: false, temporaryPasswordExpiresAt: null },
    });
    const otherLogin = await login(app, email, 'CompanyAdmin@123', code);
    const hidden = await request(app)
      .get(`/api/v1/tasks/${people.managerTaskId}`)
      .set(authHeader(otherLogin.body.data.accessToken));
    assert.equal(hidden.status, 404);

    await prisma.companySetting.deleteMany({ where: { companyId: company.body.data.company.id } });
    await prisma.leaveType.deleteMany({ where: { companyId: company.body.data.company.id } });
    await prisma.refreshToken.deleteMany({ where: { userId: adminUser.id } });
    await prisma.userSession.deleteMany({ where: { userId: adminUser.id } });
    await prisma.user.delete({ where: { id: adminUser.id } });
    await prisma.company.delete({ where: { id: company.body.data.company.id } });
  });
});
