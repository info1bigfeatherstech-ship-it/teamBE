const { getRequiredPrisma } = require('../../config/database');
const { ForbiddenError, UnauthorizedError } = require('../errors/AppError');
const { mapPrismaError } = require('../errors/prisma-error');
const { requireCompanyId } = require('../tenant/context');

const COMPANY_WIDE_ROLES = ['ADMIN', 'HR'];

const COMPANY_WIDE = Object.freeze({ restricted: false, employeeWhere: null });

function restrict(employeeWhere) {
  return Object.freeze({ restricted: true, employeeWhere });
}

/**
 * Decides whose HR records the caller may read.
 * ADMIN and HR read the whole company. A MANAGER reads their own record and
 * the people who report directly to them. A manager without an active
 * employee record reads nothing. Every other role is refused.
 */
async function resolveTeamScope(actor) {
  if (!actor?.id) {
    throw new UnauthorizedError('Authentication required');
  }
  if (COMPANY_WIDE_ROLES.includes(actor.roleCode)) {
    return COMPANY_WIDE;
  }
  if (actor.roleCode !== 'MANAGER') {
    throw new ForbiddenError('You do not have permission to perform this action');
  }

  const companyId = requireCompanyId();
  let manager;
  try {
    manager = await getRequiredPrisma().employee.findFirst({
      where: { companyId, userId: actor.id, isActive: true },
      select: { id: true },
    });
  } catch (error) {
    throw mapPrismaError(error, 'Failed to resolve team access');
  }
  if (!manager) {
    return restrict({ id: { in: [] } });
  }
  return restrict({ OR: [{ id: manager.id }, { reportingManagerId: manager.id }] });
}

function andWhere(where, extra) {
  if (!extra) {
    return where;
  }
  return { AND: [where, extra] };
}

/** Narrows a query on the Employee model. */
function scopeEmployees(where, scope) {
  return andWhere(where, scope?.employeeWhere);
}

/** Narrows a query on a model that belongs to an employee through `employee`. */
function scopeRecords(where, scope) {
  return andWhere(where, scope?.employeeWhere ? { employee: scope.employeeWhere } : null);
}

module.exports = {
  resolveTeamScope,
  scopeEmployees,
  scopeRecords,
};
