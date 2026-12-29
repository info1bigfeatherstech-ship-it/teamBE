const { ForbiddenError } = require('../../../common/errors/AppError');
const { SYSTEM_ROLE_CODES, HR_ASSIGNABLE_ROLE_CODES } = require('../constants/roles.constants');

/** Returns null when the actor may manage every role. */
function manageableRoleCodes(actor) {
  if (actor?.roleCode === SYSTEM_ROLE_CODES.ADMIN) {
    return null;
  }
  if (actor?.roleCode === SYSTEM_ROLE_CODES.HR) {
    return HR_ASSIGNABLE_ROLE_CODES;
  }
  return [];
}

function canManageRole(actor, roleCode) {
  if (roleCode === SYSTEM_ROLE_CODES.PLATFORM_ADMIN) {
    return false;
  }
  const allowed = manageableRoleCodes(actor);
  return allowed === null || allowed.includes(roleCode);
}

function assertCanAssignRole(actor, roleCode) {
  if (!canManageRole(actor, roleCode)) {
    throw new ForbiddenError(`Only an admin can assign the ${roleCode} role`);
  }
}

function assertCanManageLogin(actor, roleCode, action) {
  if (!canManageRole(actor, roleCode)) {
    throw new ForbiddenError(`Only an admin can ${action} an employee with the ${roleCode} role`);
  }
}

module.exports = {
  manageableRoleCodes,
  canManageRole,
  assertCanAssignRole,
  assertCanManageLogin,
};
