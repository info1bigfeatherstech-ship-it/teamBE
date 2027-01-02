const { ForbiddenError } = require('../errors/AppError');
const {
  getCompanyId,
  isPlatformAdminContext,
  shouldBypassRls,
} = require('./context');

const TENANT_MODELS = new Set([
  'User',
  'Department',
  'Designation',
  'Employee',
  'Shift',
  'EmployeeShiftAssignment',
  'Punch',
  'PunchCorrection',
  'AttendanceDay',
  'LeaveType',
  'LeaveBalance',
  'LeaveRequest',
  'AttendanceMonth',
  'Holiday',
  'CompanySetting',
  'TaskProject',
  'TaskProjectLead',
  'TaskProjectMember',
  'Task',
  'TaskAssignee',
  'TaskChecklistItem',
  'TaskComment',
  'TaskProof',
  'TaskActivity',
  'CorrectionRequest',
  'Notification',
]);

const WHERE_OPERATIONS = new Set([
  'findMany',
  'findFirst',
  'findFirstOrThrow',
  'count',
  'aggregate',
  'groupBy',
  'updateMany',
  'updateManyAndReturn',
  'deleteMany',
]);

const UNIQUE_READ_OPERATIONS = new Set(['findUnique', 'findUniqueOrThrow']);

function mergeWhere(where, extra) {
  return where ? { AND: [where, extra] } : extra;
}

function stampCompanyId(data, companyId) {
  if (Array.isArray(data)) {
    return data.map((row) => ({ ...row, companyId }));
  }
  return { ...(data || {}), companyId };
}

function tenantWhere() {
  const companyId = getCompanyId();
  if (companyId) {
    return { companyId };
  }
  if (isPlatformAdminContext()) {
    return { companyId: null };
  }
  return null;
}

function assertTenantAccess(model) {
  if (!TENANT_MODELS.has(model) || shouldBypassRls()) {
    return;
  }

  if (getCompanyId()) {
    return;
  }

  if (model === 'User' && isPlatformAdminContext()) {
    return;
  }

  throw new ForbiddenError('Company context is required');
}

function applyTenantArgs(model, operation, args = {}) {
  if (!TENANT_MODELS.has(model) || shouldBypassRls()) {
    return args;
  }

  const companyId = getCompanyId();
  const extraWhere = tenantWhere();
  const next = { ...args };

  if (WHERE_OPERATIONS.has(operation) && extraWhere) {
    next.where = mergeWhere(args.where, extraWhere);
  }

  if (companyId && (operation === 'create' || operation === 'createMany' || operation === 'createManyAndReturn')) {
    next.data = stampCompanyId(args.data, companyId);
  }

  if (companyId && operation === 'upsert') {
    next.create = stampCompanyId(args.create, companyId);
  }

  return next;
}

function hideForeignRecord(model, result) {
  if (!result || shouldBypassRls()) {
    return result;
  }

  if (model === 'Company') {
    const companyId = getCompanyId();
    if (companyId && result.id && result.id !== companyId && !isPlatformAdminContext()) {
      return null;
    }
    return result;
  }

  if (!TENANT_MODELS.has(model) || !Object.prototype.hasOwnProperty.call(result, 'companyId')) {
    return result;
  }

  const companyId = getCompanyId();
  if (companyId && result.companyId !== companyId) {
    return null;
  }
  if (isPlatformAdminContext() && result.companyId !== null) {
    return null;
  }
  return result;
}

function createTenantExtension() {
  return {
    name: 'tenant-isolation',
    query: {
      $allModels: {
        async $allOperations({ model, operation, args, query }) {
          assertTenantAccess(model);
          const result = await query(applyTenantArgs(model, operation, args));

          if (UNIQUE_READ_OPERATIONS.has(operation) || operation === 'findFirst' || operation === 'findFirstOrThrow') {
            const visible = hideForeignRecord(model, result);
            if (!visible && operation.endsWith('OrThrow')) {
              const { NotFoundError } = require('../errors/AppError');
              throw new NotFoundError('Resource not found');
            }
            return visible;
          }

          return result;
        },
      },
    },
  };
}

module.exports = {
  TENANT_MODELS,
  createTenantExtension,
};
