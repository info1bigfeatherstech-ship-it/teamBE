const { SYSTEM_ROLE_CODES } = require('../../roles/constants/roles.constants');

const COMPANY_WIDE_ROLES = [SYSTEM_ROLE_CODES.ADMIN, SYSTEM_ROLE_CODES.HR];
const TEAM_ASSIGN_ROLES = [SYSTEM_ROLE_CODES.MANAGER, SYSTEM_ROLE_CODES.TEAM_LEAD];

function isCompanyWide(actor) {
  return COMPANY_WIDE_ROLES.includes(actor?.roleCode);
}

function canAssignOthers(actor) {
  return isCompanyWide(actor) || TEAM_ASSIGN_ROLES.includes(actor?.roleCode);
}

function canAssignDepartment(actor) {
  return isCompanyWide(actor);
}

function canManageProjects(actor) {
  return isCompanyWide(actor) || actor?.roleCode === SYSTEM_ROLE_CODES.MANAGER;
}

/** Who may assign other people on a task that has no project. */
function canAssignWithoutProject(actor) {
  return isCompanyWide(actor) || actor?.roleCode === SYSTEM_ROLE_CODES.MANAGER;
}

function canCreateProject(actor) {
  return canManageProjects(actor);
}

module.exports = {
  COMPANY_WIDE_ROLES,
  TEAM_ASSIGN_ROLES,
  isCompanyWide,
  canAssignOthers,
  canAssignDepartment,
  canManageProjects,
  canAssignWithoutProject,
  canCreateProject,
};
