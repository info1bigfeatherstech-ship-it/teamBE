const MODULE_NAME = 'punches';
const ROUTE_PREFIX = '/punches';

const PUNCH_METHODS = ['FINGERPRINT', 'FACE', 'MANUAL'];
const PUNCH_SOURCES = ['TERMINAL', 'MANUAL', 'SIMULATOR'];
const API_PUNCH_SOURCES = ['MANUAL', 'SIMULATOR'];
const SORTABLE_FIELDS = ['punchedAt', 'officeDate', 'createdAt'];
const SORT_ORDERS = ['asc', 'desc'];

const EMPLOYEE_CODE_REGEX = /^[A-Z0-9][A-Z0-9_-]{1,29}$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const OFFSET_DATETIME_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** Clock skew allowed for a punch that is slightly ahead of server time. */
const FUTURE_PUNCH_SKEW_MS = 2 * 60 * 1000;

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  PUNCH_METHODS,
  PUNCH_SOURCES,
  API_PUNCH_SOURCES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  EMPLOYEE_CODE_REGEX,
  DATE_ONLY_REGEX,
  OFFSET_DATETIME_REGEX,
  FUTURE_PUNCH_SKEW_MS,
};
