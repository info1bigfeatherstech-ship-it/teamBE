process.env.RATE_LIMIT_AUTH_MAX = '1000';
process.env.RATE_LIMIT_MAX = '10000';

const { before, after, describe, it } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const request = require('supertest');
const createApp = require('../../src/app');
const { connectDatabase, disconnectDatabase, getRequiredPrisma } = require('../../src/config/database');
const {
  loginAsAdmin,
  loginAsPlatformAdmin,
  loginAsRole,
  login,
  authHeader,
} = require('../helpers/auth');
const { officeDateOf, officeDayStart } = require('../../src/modules/punches/utils/punch-time');
const { runWithTenantAsync } = require('../../src/common/tenant/context');
const { defaultCompanySettings } = require('../../src/modules/settings/constants/settings.constants');

const app = createApp();
const createdCompanyIds = [];
let admin;
let platform;
let employeeRole;
let managerRole;
let hrRole;
let teamCompany;

function send(method, path = '', token = admin.accessToken) {
  return request(app)[method](`/api/v1/settings${path}`).set(authHeader(token));
}

async function restoreTeamSettings() {
  const prisma = getRequiredPrisma();
  await prisma.company.update({
    where: { id: teamCompany.id },
    data: { timezone: 'Asia/Kolkata' },
  });
  await prisma.companySetting.update({
    where: { companyId: teamCompany.id },
    data: defaultCompanySettings(),
  });
}

describe('Company settings', () => {
  before(async () => {
    await connectDatabase();
    admin = await loginAsAdmin(app);
    platform = await loginAsPlatformAdmin(app);
    employeeRole = await loginAsRole(app, 'EMPLOYEE');
    managerRole = await loginAsRole(app, 'MANAGER');
    hrRole = await loginAsRole(app, 'HR');
    teamCompany = await getRequiredPrisma().company.findUnique({ where: { code: 'TEAMCENTRO' } });
    await restoreTeamSettings();
  });

  after(async () => {
    const prisma = getRequiredPrisma();
    await restoreTeamSettings();
    await prisma.refreshToken.deleteMany({
      where: { userId: { in: [employeeRole.user.id, managerRole.user.id, hrRole.user.id] } },
    });
    await prisma.userSession.deleteMany({
      where: { userId: { in: [employeeRole.user.id, managerRole.user.id, hrRole.user.id] } },
    });
    await prisma.user.deleteMany({
      where: { id: { in: [employeeRole.user.id, managerRole.user.id, hrRole.user.id] } },
    });
    if (createdCompanyIds.length > 0) {
      const employees = await prisma.employee.findMany({
        where: { companyId: { in: createdCompanyIds } },
        select: { id: true },
      });
      const employeeIds = employees.map((employee) => employee.id);
      const users = await prisma.user.findMany({
        where: { companyId: { in: createdCompanyIds } },
        select: { id: true },
      });
      const userIds = users.map((user) => user.id);
      await prisma.attendanceDay.deleteMany({ where: { employeeId: { in: employeeIds } } });
      await prisma.punch.deleteMany({ where: { employeeId: { in: employeeIds } } });
      await prisma.leaveRequest.deleteMany({ where: { employeeId: { in: employeeIds } } });
      await prisma.leaveBalance.deleteMany({ where: { employeeId: { in: employeeIds } } });
      await prisma.employeeShiftAssignment.deleteMany({ where: { employeeId: { in: employeeIds } } });
      await prisma.employee.deleteMany({ where: { id: { in: employeeIds } } });
      await prisma.shift.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.department.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.designation.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.leaveType.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.companySetting.deleteMany({ where: { companyId: { in: createdCompanyIds } } });
      await prisma.refreshToken.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.userSession.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.company.deleteMany({ where: { id: { in: createdCompanyIds } } });
    }
    await disconnectDatabase();
  });

  it('exposes a public status route', async () => {
    const response = await request(app).get('/api/v1/settings/status');
    assert.equal(response.status, 200);
    assert.equal(response.body.data.module, 'settings');
    assert.equal(response.body.data.persistence, 'ready');
  });

  it('returns the current company settings', async () => {
    const response = await send('get');
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.data.timezone, 'Asia/Kolkata');
    assert.equal(response.body.data.attendanceFullDayPercent, 75);
    assert.equal(response.body.data.attendanceHalfDayPercent, 40);
    assert.equal(response.body.data.leaveHalfDayEnabled, true);
    assert.equal(response.body.data.attendanceShortDayEnabled, false);
    assert.equal(response.body.data.leaveShortEnabled, false);
    assert.equal(response.body.data.leaveHourlyEnabled, false);
    assert.equal(response.body.data.leaveHalfDayCharge, 0.5);
    assert.equal(response.body.data.leaveShortCharge, 0.25);
    assert.equal(response.body.data.attendanceShortDayPercent, 25);
    assert.equal(response.body.data.attendanceShortDayCredit, 0.75);
    assert.equal(response.body.data.attendanceBreakRule, 'HALF_SHIFT');
    assert.equal(response.body.data.attendanceRepeatPunchMinutes, 1);
    assert.equal(response.body.data.attendanceSinglePunchStatus, 'MISSING_PUNCH');
    assert.equal(response.body.data.leaveHourlyMaxHours, 4);
    assert.equal(response.body.data.payrollDayBasis, 'CALENDAR');
  });

  it('lets every company role read settings and only ADMIN or HR update them', async () => {
    assert.equal((await send('get', '', employeeRole.accessToken)).status, 200);
    assert.equal((await send('get', '', managerRole.accessToken)).status, 200);
    assert.equal((await send('patch', '', employeeRole.accessToken).send({ leaveHalfDayEnabled: false })).status, 403);
    assert.equal((await send('patch', '', managerRole.accessToken).send({ leaveHalfDayEnabled: false })).status, 403);

    const hrUpdate = await send('patch', '', hrRole.accessToken).send({ payrollDayBasis: 'WORKING' });
    assert.equal(hrUpdate.status, 200, JSON.stringify(hrUpdate.body));
    assert.equal(hrUpdate.body.data.payrollDayBasis, 'WORKING');
    await restoreTeamSettings();
  });

  it('rejects an empty patch, invalid percents, and an unknown timezone', async () => {
    const empty = await send('patch').send({});
    assert.equal(empty.status, 422);

    const inverted = await send('patch').send({
      attendanceFullDayPercent: 40,
      attendanceHalfDayPercent: 50,
    });
    assert.equal(inverted.status, 422);

    const shortAboveHalf = await send('patch').send({ attendanceShortDayPercent: 40 });
    assert.equal(shortAboveHalf.status, 422);

    const shortChargeAboveHalf = await send('patch').send({ leaveShortCharge: 0.75, leaveHalfDayCharge: 0.5 });
    assert.equal(shortChargeAboveHalf.status, 422);

    const timezone = await send('patch').send({ timezone: 'Not/AZone' });
    assert.equal(timezone.status, 422);
  });

  it('blocks a platform admin from company settings', async () => {
    const response = await send('get', '', platform.accessToken);
    assert.equal(response.status, 403);
  });

  it('keeps settings isolated between companies', async () => {
    const code = `S${crypto.randomUUID().replace(/-/g, '').slice(0, 8).toUpperCase()}`;
    const email = `admin.${code.toLowerCase()}@example.local`;
    const created = await request(app)
      .post('/api/v1/companies')
      .set(authHeader(platform.accessToken))
      .send({
        name: `Settings ${code}`,
        code,
        timezone: 'Asia/Kolkata',
        admin: {
          email,
          firstName: 'Settings',
          lastName: 'Admin',
          password: 'CompanyAdmin@123',
        },
      });
    assert.equal(created.status, 201, JSON.stringify(created.body));
    createdCompanyIds.push(created.body.data.company.id);

    const prisma = getRequiredPrisma();
    const adminUser = await prisma.user.findFirst({
      where: { email, companyId: created.body.data.company.id },
    });
    await prisma.user.update({
      where: { id: adminUser.id },
      data: { mustChangePassword: false, temporaryPasswordExpiresAt: null },
    });

    const otherLogin = await login(app, email, 'CompanyAdmin@123', code);
    assert.equal(otherLogin.status, 200);

    const patched = await send('patch', '', otherLogin.body.data.accessToken).send({
      attendanceFullDayPercent: 90,
      attendanceHalfDayPercent: 50,
      payrollDayBasis: 'WORKING',
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    assert.equal(patched.body.data.attendanceFullDayPercent, 90);

    const team = await send('get');
    assert.equal(team.status, 200);
    assert.equal(team.body.data.attendanceFullDayPercent, 75);
    assert.equal(team.body.data.payrollDayBasis, 'CALENDAR');
  });

  it('uses the company half-day leave switch', async () => {
    const disabled = await send('patch').send({ leaveHalfDayEnabled: false });
    assert.equal(disabled.status, 200, JSON.stringify(disabled.body));

    const suffix = Date.now();
    const prisma = getRequiredPrisma();
    let department;
    let designation;
    let shift;
    let employee;
    try {
      department = await request(app)
        .post('/api/v1/organization/departments')
        .set(authHeader(admin.accessToken))
        .send({ name: `Half Dept ${suffix}`, code: `HALFD_${suffix}` });
      assert.equal(department.status, 201, JSON.stringify(department.body));
      designation = await request(app)
        .post('/api/v1/organization/designations')
        .set(authHeader(admin.accessToken))
        .send({ name: `Half Title ${suffix}`, code: `HALFT_${suffix}` });
      assert.equal(designation.status, 201, JSON.stringify(designation.body));
      shift = await request(app)
        .post('/api/v1/shifts')
        .set(authHeader(admin.accessToken))
        .send({
          name: `Half Shift ${suffix}`,
          code: `HALFS_${suffix}`,
          startTime: '09:30',
          endTime: '18:30',
          graceMinutes: 10,
          breakMinutes: 60,
          weeklyOffDays: [0],
        });
      assert.equal(shift.status, 201, JSON.stringify(shift.body));
      employee = await request(app)
        .post('/api/v1/employees')
        .set(authHeader(admin.accessToken))
        .send({
          employeeCode: `HALF-${suffix}`,
          firstName: 'Half',
          lastName: 'Worker',
          email: `half.${suffix}@teamcentro.local`,
          departmentId: department.body.data.id,
          designationId: designation.body.data.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        });
      assert.equal(employee.status, 201, JSON.stringify(employee.body));
      const assigned = await request(app)
        .post('/api/v1/shifts/assignments')
        .set(authHeader(admin.accessToken))
        .send({
          employeeId: employee.body.data.id,
          shiftId: shift.body.data.id,
          effectiveFrom: '2026-04-01',
        });
      assert.equal(assigned.status, 201, JSON.stringify(assigned.body));

      const types = await request(app).get('/api/v1/leaves/types').set(authHeader(admin.accessToken));
      assert.equal(types.status, 200);
      const casual = types.body.data.find((type) => type.code === 'CL');
      assert.ok(casual);
      await request(app)
        .put('/api/v1/leaves/balances')
        .set(authHeader(admin.accessToken))
        .send({
          employeeId: employee.body.data.id,
          leaveTypeId: casual.id,
          year: 2026,
          allocated: 12,
        });

      const blocked = await request(app)
        .post('/api/v1/leaves')
        .set(authHeader(admin.accessToken))
        .send({
          employeeId: employee.body.data.id,
          leaveTypeId: casual.id,
          from: '2026-12-15',
          to: '2026-12-15',
          dayPart: 'FIRST_HALF',
          reason: 'Half day should be blocked',
        });
      assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
      assert.match(blocked.body.message, /Half-day leave is disabled/);
    } finally {
      if (employee?.body?.data?.id) {
        await prisma.leaveBalance.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.leaveRequest.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.employeeShiftAssignment.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.employee.delete({ where: { id: employee.body.data.id } });
      }
      if (shift?.body?.data?.id) {
        await prisma.shift.delete({ where: { id: shift.body.data.id } });
      }
      if (department?.body?.data?.id) {
        await prisma.department.delete({ where: { id: department.body.data.id } });
      }
      if (designation?.body?.data?.id) {
        await prisma.designation.delete({ where: { id: designation.body.data.id } });
      }
      await restoreTeamSettings();
    }
  });

  it('lets ADMIN change the company timezone through settings', async () => {
    const patched = await send('patch').send({ timezone: 'UTC' });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));
    assert.equal(patched.body.data.timezone, 'UTC');

    const current = await send('get');
    assert.equal(current.status, 200);
    assert.equal(current.body.data.timezone, 'UTC');
    await restoreTeamSettings();
  });

  it('uses the company timezone for office dates', async () => {
    const instant = new Date('2026-04-02T00:30:00+05:30');
    const kolkataStart = officeDayStart('2026-04-02');
    assert.equal(kolkataStart.toISOString(), '2026-04-01T18:30:00.000Z');

    await runWithTenantAsync({ timezone: 'UTC', companyId: teamCompany.id }, async () => {
      assert.equal(officeDateOf(instant), '2026-04-01');
      assert.equal(officeDayStart('2026-04-02').toISOString(), '2026-04-02T00:00:00.000Z');
    });
  });

  it('uses company attendance percents when calculating a day', async () => {
    const patched = await send('patch').send({
      attendanceFullDayPercent: 95,
      attendanceHalfDayPercent: 90,
    });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));

    const suffix = Date.now();
    try {
      const department = await request(app)
        .post('/api/v1/organization/departments')
        .set(authHeader(admin.accessToken))
        .send({ name: `Settings Dept ${suffix}`, code: `SETD_${suffix}` });
      assert.equal(department.status, 201, JSON.stringify(department.body));
      const designation = await request(app)
        .post('/api/v1/organization/designations')
        .set(authHeader(admin.accessToken))
        .send({ name: `Settings Title ${suffix}`, code: `SETT_${suffix}` });
      assert.equal(designation.status, 201, JSON.stringify(designation.body));
      const shift = await request(app)
        .post('/api/v1/shifts')
        .set(authHeader(admin.accessToken))
        .send({
          name: `Settings Shift ${suffix}`,
          code: `SETS_${suffix}`,
          startTime: '09:30',
          endTime: '18:30',
          graceMinutes: 10,
          breakMinutes: 60,
          weeklyOffDays: [0],
        });
      assert.equal(shift.status, 201, JSON.stringify(shift.body));
      const employee = await request(app)
        .post('/api/v1/employees')
        .set(authHeader(admin.accessToken))
        .send({
          employeeCode: `SET-${suffix}`,
          firstName: 'Settings',
          lastName: 'Worker',
          email: `settings.${suffix}@teamcentro.local`,
          departmentId: department.body.data.id,
          designationId: designation.body.data.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        });
      assert.equal(employee.status, 201, JSON.stringify(employee.body));
      const assigned = await request(app)
        .post('/api/v1/shifts/assignments')
        .set(authHeader(admin.accessToken))
        .send({
          employeeId: employee.body.data.id,
          shiftId: shift.body.data.id,
          effectiveFrom: '2026-04-01',
        });
      assert.equal(assigned.status, 201, JSON.stringify(assigned.body));

      // 09:30-17:30 with a 60 minute break is 420 worked minutes of 480 scheduled (~87.5%).
      for (const time of ['2026-04-02T09:30:00+05:30', '2026-04-02T17:30:00+05:30']) {
        const punch = await request(app)
          .post('/api/v1/punches')
          .set(authHeader(admin.accessToken))
          .send({
            employeeCode: employee.body.data.employeeCode,
            punchedAt: time,
            method: 'FINGERPRINT',
            source: 'SIMULATOR',
          });
        assert.equal(punch.status, 201, JSON.stringify(punch.body));
      }

      const calculated = await request(app)
        .post('/api/v1/attendance/calculate')
        .set(authHeader(admin.accessToken))
        .send({ from: '2026-04-02', to: '2026-04-02', employeeId: employee.body.data.id });
      assert.equal(calculated.status, 200, JSON.stringify(calculated.body));

      const day = await request(app)
        .get('/api/v1/attendance')
        .query({ employeeId: employee.body.data.id, from: '2026-04-02', to: '2026-04-02' })
        .set(authHeader(admin.accessToken));
      assert.equal(day.status, 200, JSON.stringify(day.body));
      assert.equal(day.body.data[0].status, 'ABSENT');

      const prisma = getRequiredPrisma();
      await prisma.attendanceDay.deleteMany({ where: { employeeId: employee.body.data.id } });
      await prisma.punch.deleteMany({ where: { employeeId: employee.body.data.id } });
      await prisma.employeeShiftAssignment.deleteMany({ where: { employeeId: employee.body.data.id } });
      await prisma.employee.delete({ where: { id: employee.body.data.id } });
      await prisma.shift.delete({ where: { id: shift.body.data.id } });
      await prisma.department.delete({ where: { id: department.body.data.id } });
      await prisma.designation.delete({ where: { id: designation.body.data.id } });
    } finally {
      await restoreTeamSettings();
    }
  });

  it('applies company short-leave and hourly-leave rules', async () => {
    const enabled = await send('patch').send({ leaveShortEnabled: true, leaveHourlyEnabled: true });
    assert.equal(enabled.status, 200, JSON.stringify(enabled.body));

    const suffix = Date.now();
    const prisma = getRequiredPrisma();
    let department;
    let designation;
    let shift;
    let employee;
    try {
      department = await request(app)
        .post('/api/v1/organization/departments')
        .set(authHeader(admin.accessToken))
        .send({ name: `Policy Dept ${suffix}`, code: `POLD_${suffix}` });
      designation = await request(app)
        .post('/api/v1/organization/designations')
        .set(authHeader(admin.accessToken))
        .send({ name: `Policy Title ${suffix}`, code: `POLT_${suffix}` });
      shift = await request(app)
        .post('/api/v1/shifts')
        .set(authHeader(admin.accessToken))
        .send({
          name: `Policy Shift ${suffix}`,
          code: `POLS_${suffix}`,
          startTime: '09:30',
          endTime: '18:30',
          graceMinutes: 10,
          breakMinutes: 60,
          weeklyOffDays: [0],
        });
      employee = await request(app)
        .post('/api/v1/employees')
        .set(authHeader(admin.accessToken))
        .send({
          employeeCode: `POL-${suffix}`,
          firstName: 'Policy',
          lastName: 'Worker',
          email: `policy.${suffix}@teamcentro.local`,
          departmentId: department.body.data.id,
          designationId: designation.body.data.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        });
      assert.equal(employee.status, 201, JSON.stringify(employee.body));
      const assigned = await request(app)
        .post('/api/v1/shifts/assignments')
        .set(authHeader(admin.accessToken))
        .send({ employeeId: employee.body.data.id, shiftId: shift.body.data.id, effectiveFrom: '2026-04-01' });
      assert.equal(assigned.status, 201, JSON.stringify(assigned.body));

      const types = await request(app).get('/api/v1/leaves/types').set(authHeader(admin.accessToken));
      const casual = types.body.data.find((type) => type.code === 'CL');
      assert.equal(casual.allowShortLeave, true);
      await request(app)
        .put('/api/v1/leaves/balances')
        .set(authHeader(admin.accessToken))
        .send({ employeeId: employee.body.data.id, leaveTypeId: casual.id, year: 2026, allocated: 12 });

      await restoreTeamSettings();
      const blocked = await request(app)
        .post('/api/v1/leaves')
        .set(authHeader(admin.accessToken))
        .send({
          employeeId: employee.body.data.id,
          leaveTypeId: casual.id,
          from: '2026-12-16',
          to: '2026-12-16',
          dayPart: 'SHORT',
          reason: 'Short leave still default off',
        });
      assert.equal(blocked.status, 409, JSON.stringify(blocked.body));
      assert.match(blocked.body.message, /Short leave is disabled/);

      const reenabled = await send('patch').send({ leaveShortEnabled: true, leaveHourlyEnabled: true });
      assert.equal(reenabled.status, 200, JSON.stringify(reenabled.body));

      const shortLeave = await request(app)
        .post('/api/v1/leaves')
        .set(authHeader(admin.accessToken))
        .send({
          employeeId: employee.body.data.id,
          leaveTypeId: casual.id,
          from: '2026-12-16',
          to: '2026-12-16',
          dayPart: 'SHORT',
          reason: 'Company short leave',
        });
      assert.equal(shortLeave.status, 201, JSON.stringify(shortLeave.body));
      assert.equal(shortLeave.body.data.days, 0.25);

      const hourly = await request(app)
        .post('/api/v1/leaves')
        .set(authHeader(admin.accessToken))
        .send({
          employeeId: employee.body.data.id,
          leaveTypeId: casual.id,
          from: '2026-12-17',
          to: '2026-12-17',
          dayPart: 'HOURLY',
          hours: 2,
          reason: 'Company hourly leave',
        });
      assert.equal(hourly.status, 201, JSON.stringify(hourly.body));
      assert.equal(hourly.body.data.days, 0.25);
      assert.equal(hourly.body.data.hours, 2);
    } finally {
      if (employee?.body?.data?.id) {
        await prisma.leaveRequest.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.leaveBalance.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.employeeShiftAssignment.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.employee.delete({ where: { id: employee.body.data.id } });
      }
      if (shift?.body?.data?.id) await prisma.shift.delete({ where: { id: shift.body.data.id } });
      if (department?.body?.data?.id) await prisma.department.delete({ where: { id: department.body.data.id } });
      if (designation?.body?.data?.id) await prisma.designation.delete({ where: { id: designation.body.data.id } });
      await restoreTeamSettings();
    }
  });

  it('marks a short attendance day when the company enables that status', async () => {
    const patched = await send('patch').send({ attendanceShortDayEnabled: true });
    assert.equal(patched.status, 200, JSON.stringify(patched.body));

    const suffix = Date.now();
    const prisma = getRequiredPrisma();
    let department;
    let designation;
    let shift;
    let employee;
    try {
      department = await request(app)
        .post('/api/v1/organization/departments')
        .set(authHeader(admin.accessToken))
        .send({ name: `Short Dept ${suffix}`, code: `SHTD_${suffix}` });
      designation = await request(app)
        .post('/api/v1/organization/designations')
        .set(authHeader(admin.accessToken))
        .send({ name: `Short Title ${suffix}`, code: `SHTT_${suffix}` });
      shift = await request(app)
        .post('/api/v1/shifts')
        .set(authHeader(admin.accessToken))
        .send({
          name: `Short Shift ${suffix}`,
          code: `SHTS_${suffix}`,
          startTime: '09:30',
          endTime: '18:30',
          graceMinutes: 10,
          breakMinutes: 60,
          weeklyOffDays: [0],
        });
      employee = await request(app)
        .post('/api/v1/employees')
        .set(authHeader(admin.accessToken))
        .send({
          employeeCode: `SHT-${suffix}`,
          firstName: 'Short',
          lastName: 'Worker',
          email: `short.${suffix}@teamcentro.local`,
          departmentId: department.body.data.id,
          designationId: designation.body.data.id,
          dateOfJoining: '2026-04-01',
          employmentType: 'FULL_TIME',
        });
      assert.equal(employee.status, 201, JSON.stringify(employee.body));
      const assigned = await request(app)
        .post('/api/v1/shifts/assignments')
        .set(authHeader(admin.accessToken))
        .send({ employeeId: employee.body.data.id, shiftId: shift.body.data.id, effectiveFrom: '2026-04-01' });
      assert.equal(assigned.status, 201, JSON.stringify(assigned.body));

      for (const time of ['2026-04-02T09:30:00+05:30', '2026-04-02T12:00:00+05:30']) {
        const punch = await request(app)
          .post('/api/v1/punches')
          .set(authHeader(admin.accessToken))
          .send({
            employeeCode: employee.body.data.employeeCode,
            punchedAt: time,
            method: 'FINGERPRINT',
            source: 'SIMULATOR',
          });
        assert.equal(punch.status, 201, JSON.stringify(punch.body));
      }

      const calculated = await request(app)
        .post('/api/v1/attendance/calculate')
        .set(authHeader(admin.accessToken))
        .send({ from: '2026-04-02', to: '2026-04-02', employeeId: employee.body.data.id });
      assert.equal(calculated.status, 200, JSON.stringify(calculated.body));

      const day = await request(app)
        .get('/api/v1/attendance')
        .query({ employeeId: employee.body.data.id, from: '2026-04-02', to: '2026-04-02' })
        .set(authHeader(admin.accessToken));
      assert.equal(day.status, 200, JSON.stringify(day.body));
      assert.equal(day.body.data[0].status, 'SHORT_DAY');
    } finally {
      if (employee?.body?.data?.id) {
        await prisma.attendanceDay.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.punch.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.employeeShiftAssignment.deleteMany({ where: { employeeId: employee.body.data.id } });
        await prisma.employee.delete({ where: { id: employee.body.data.id } });
      }
      if (shift?.body?.data?.id) await prisma.shift.delete({ where: { id: shift.body.data.id } });
      if (department?.body?.data?.id) await prisma.department.delete({ where: { id: department.body.data.id } });
      if (designation?.body?.data?.id) await prisma.designation.delete({ where: { id: designation.body.data.id } });
      await restoreTeamSettings();
    }
  });
});
