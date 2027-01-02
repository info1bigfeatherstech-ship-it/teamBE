const MODULE_NAME = 'employees';
const ROUTE_PREFIX = '/employees';

const SORTABLE_FIELDS = ['employeeCode', 'firstName', 'lastName', 'dateOfJoining', 'createdAt', 'updatedAt'];
const SORT_ORDERS = ['asc', 'desc'];
const EMPLOYMENT_TYPES = ['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN'];

const EMPLOYEE_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,29}$/;
const PHONE_REGEX = /^\+?[0-9]{10,15}$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MAX_MANAGER_CHAIN = 50;

module.exports = {
  MAX_MANAGER_CHAIN,
  MODULE_NAME,
  ROUTE_PREFIX,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  EMPLOYMENT_TYPES,
  EMPLOYEE_CODE_REGEX,
  PHONE_REGEX,
  DATE_ONLY_REGEX,
};
