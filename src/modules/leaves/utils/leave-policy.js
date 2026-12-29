const { ForbiddenError } = require('../../../common/errors/AppError');

function canDecide(actor, employee, actorEmployeeId) {
  if (actor.roleCode === 'ADMIN' || actor.roleCode === 'HR') {
    return true;
  }
  return (
    actor.roleCode === 'MANAGER' &&
    actorEmployeeId &&
    employee.reportingManagerId === actorEmployeeId &&
    employee.id !== actorEmployeeId
  );
}

function assertCanDecide(actor, employee, actorEmployeeId) {
  if (employee.userId && employee.userId === actor.id) {
    throw new ForbiddenError('You cannot decide your own leave request');
  }
  if (!canDecide(actor, employee, actorEmployeeId)) {
    throw new ForbiddenError('You cannot decide this leave request');
  }
}

function assertCanCancel(actor, request, actorEmployeeId) {
  const own = actorEmployeeId && request.employeeId === actorEmployeeId;
  if (request.status === 'PENDING' && (own || actor.roleCode === 'ADMIN' || actor.roleCode === 'HR')) {
    return;
  }
  if (request.status === 'APPROVED' && (actor.roleCode === 'ADMIN' || actor.roleCode === 'HR')) {
    return;
  }
  throw new ForbiddenError('You cannot cancel this leave request');
}

module.exports = {
  canDecide,
  assertCanDecide,
  assertCanCancel,
};
