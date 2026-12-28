const MODULE_NAME = 'attendance';
const ROUTE_PREFIX = '/attendance';

const ATTENDANCE_STATUS = {
  PRESENT: 'PRESENT',
  HALF_DAY: 'HALF_DAY',
  ABSENT: 'ABSENT',
  WEEKLY_OFF: 'WEEKLY_OFF',
  MISSING_PUNCH: 'MISSING_PUNCH',
  IN_PROGRESS: 'IN_PROGRESS',
};

const ATTENDANCE_STATUSES = Object.values(ATTENDANCE_STATUS);
const SORTABLE_FIELDS = ['date', 'status', 'lateMinutes', 'workedMinutes', 'calculatedAt'];
const SORT_ORDERS = ['asc', 'desc'];

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

const MAX_CALCULATE_DAYS = 31;
const MAX_QUERY_DAYS = 93;

/** Punches closer than this to the first punch are treated as a repeated tap. */
const REPEAT_PUNCH_WINDOW_MS = 60 * 1000;

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  ATTENDANCE_STATUS,
  ATTENDANCE_STATUSES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  MONTH_REGEX,
  MAX_CALCULATE_DAYS,
  MAX_QUERY_DAYS,
  REPEAT_PUNCH_WINDOW_MS,
};
