const MODULE_NAME = 'shifts';
const ROUTE_PREFIX = '/shifts';

const SORTABLE_FIELDS = ['name', 'code', 'startTime', 'createdAt', 'updatedAt'];
const SORT_ORDERS = ['asc', 'desc'];
const SHIFT_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,49}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/** Office calendar used to decide which shift is current today. */
const COMPANY_TIME_ZONE = 'Asia/Kolkata';

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  SHIFT_CODE_REGEX,
  TIME_REGEX,
  DATE_ONLY_REGEX,
  COMPANY_TIME_ZONE,
  WEEKDAY_NAMES,
};
