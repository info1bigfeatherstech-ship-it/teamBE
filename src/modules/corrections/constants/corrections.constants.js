const MODULE_NAME = 'corrections';
const ROUTE_PREFIX = '/corrections';

const CORRECTION_TYPES = ['ADD', 'IGNORE', 'RESTORE'];
const SORTABLE_FIELDS = ['createdAt', 'shiftDate'];
const SORT_ORDERS = ['asc', 'desc'];
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const OFFSET_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
const MIN_REASON_LENGTH = 5;
const MAX_REASON_LENGTH = 500;

const REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'];
/** Most pending correction requests one employee can hold at a time. */
const MAX_PENDING_REQUESTS = 10;

module.exports = {
  REQUEST_STATUSES,
  MAX_PENDING_REQUESTS,
  MODULE_NAME,
  ROUTE_PREFIX,
  CORRECTION_TYPES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  OFFSET_DATETIME_REGEX,
  MIN_REASON_LENGTH,
  MAX_REASON_LENGTH,
};
