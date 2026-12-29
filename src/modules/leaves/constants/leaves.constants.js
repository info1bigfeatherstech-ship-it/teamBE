const MODULE_NAME = 'leaves';
const ROUTE_PREFIX = '/leaves';

const LEAVE_DAY_PARTS = ['FULL', 'FIRST_HALF', 'SECOND_HALF'];
const LEAVE_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];
const TYPE_SORTABLE_FIELDS = ['name', 'code', 'createdAt', 'updatedAt'];
const REQUEST_SORTABLE_FIELDS = ['fromDate', 'toDate', 'createdAt', 'status', 'days'];
const SORT_ORDERS = ['asc', 'desc'];
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const LEAVE_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,49}$/;
const MAX_REQUEST_DAYS = 31;
const MIN_REASON_LENGTH = 5;
const MAX_REASON_LENGTH = 500;

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  LEAVE_DAY_PARTS,
  LEAVE_REQUEST_STATUSES,
  TYPE_SORTABLE_FIELDS,
  REQUEST_SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  LEAVE_CODE_REGEX,
  MAX_REQUEST_DAYS,
  MIN_REASON_LENGTH,
  MAX_REASON_LENGTH,
};
