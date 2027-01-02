/**
 * Central API route registry.
 * Each module exposes its own router from src/modules/<module>/index.js
 */
const authModule = require('../modules/auth');
const companiesModule = require('../modules/companies');
const usersModule = require('../modules/users');
const rolesModule = require('../modules/roles');
const employeesModule = require('../modules/employees');
const organizationModule = require('../modules/organization');
const documentsModule = require('../modules/documents');
const shiftsModule = require('../modules/shifts');
const devicesModule = require('../modules/devices');
const punchesModule = require('../modules/punches');
const attendanceModule = require('../modules/attendance');
const correctionsModule = require('../modules/corrections');
const leavesModule = require('../modules/leaves');
const monthsModule = require('../modules/months');
const holidaysModule = require('../modules/holidays');
const payrollModule = require('../modules/payroll');
const tasksModule = require('../modules/tasks');
const dashboardModule = require('../modules/dashboard');
const reportsModule = require('../modules/reports');
const settingsModule = require('../modules/settings');
const notificationsModule = require('../modules/notifications');
const auditModule = require('../modules/audit');
const realtimeModule = require('../modules/realtime');

const moduleRouters = [
  { path: authModule.routePrefix, router: authModule.routes },
  { path: companiesModule.routePrefix, router: companiesModule.routes },
  { path: usersModule.routePrefix, router: usersModule.routes },
  { path: rolesModule.routePrefix, router: rolesModule.routes },
  { path: employeesModule.routePrefix, router: employeesModule.routes },
  { path: organizationModule.routePrefix, router: organizationModule.routes },
  { path: documentsModule.routePrefix, router: documentsModule.routes },
  { path: shiftsModule.routePrefix, router: shiftsModule.routes },
  { path: devicesModule.routePrefix, router: devicesModule.routes },
  { path: punchesModule.routePrefix, router: punchesModule.routes },
  { path: attendanceModule.routePrefix, router: attendanceModule.routes },
  { path: correctionsModule.routePrefix, router: correctionsModule.routes },
  { path: leavesModule.routePrefix, router: leavesModule.routes },
  { path: monthsModule.routePrefix, router: monthsModule.routes },
  { path: holidaysModule.routePrefix, router: holidaysModule.routes },
  { path: payrollModule.routePrefix, router: payrollModule.routes },
  { path: tasksModule.routePrefix, router: tasksModule.routes },
  { path: dashboardModule.routePrefix, router: dashboardModule.routes },
  { path: reportsModule.routePrefix, router: reportsModule.routes },
  { path: settingsModule.routePrefix, router: settingsModule.routes },
  { path: notificationsModule.routePrefix, router: notificationsModule.routes },
  { path: auditModule.routePrefix, router: auditModule.routes },
  { path: realtimeModule.routePrefix, router: realtimeModule.routes },
];

module.exports = {
  moduleRouters,
};
