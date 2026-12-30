const MODULE_NAME = 'roles';
const ROUTE_PREFIX = '/roles';

const SYSTEM_ROLE_CODES = {
  PLATFORM_ADMIN: 'PLATFORM_ADMIN',
  ADMIN: 'ADMIN',
  HR: 'HR',
  MANAGER: 'MANAGER',
  TEAM_LEAD: 'TEAM_LEAD',
  EMPLOYEE: 'EMPLOYEE',
};

/** Roles HR may give to an employee login. Every other role is managed only by ADMIN. */
const HR_ASSIGNABLE_ROLE_CODES = [
  SYSTEM_ROLE_CODES.EMPLOYEE,
  SYSTEM_ROLE_CODES.TEAM_LEAD,
  SYSTEM_ROLE_CODES.MANAGER,
];

const SORTABLE_FIELDS = ['name', 'code', 'createdAt', 'updatedAt'];
const SORT_ORDERS = ['asc', 'desc'];

const ROLE_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,49}$/;

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  SYSTEM_ROLE_CODES,
  HR_ASSIGNABLE_ROLE_CODES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  ROLE_CODE_REGEX,
};
