const MODULE_NAME = 'attendance';
const ROUTE_PREFIX = '/attendance';

const ATTENDANCE_STATUS = {
  PRESENT: 'PRESENT',
  HALF_DAY: 'HALF_DAY',
  SHORT_DAY: 'SHORT_DAY',
  ABSENT: 'ABSENT',
  WEEKLY_OFF: 'WEEKLY_OFF',
  MISSING_PUNCH: 'MISSING_PUNCH',
  IN_PROGRESS: 'IN_PROGRESS',
  LEAVE: 'LEAVE',
  HOLIDAY: 'HOLIDAY',
};

const ATTENDANCE_STATUSES = Object.values(ATTENDANCE_STATUS);

const PUNCH_TIMELINE_TYPE = {
  CHECK_IN: 'CHECK_IN',
  MIDDLE: 'MIDDLE',
  LATEST: 'LATEST',
  CHECK_OUT: 'CHECK_OUT',
};
const SORTABLE_FIELDS = ['date', 'status', 'lateMinutes', 'workedMinutes', 'calculatedAt'];
const SORT_ORDERS = ['asc', 'desc'];

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_REGEX = /^\d{4}-(0[1-9]|1[0-2])$/;

const MAX_CALCULATE_DAYS = 31;
const MAX_QUERY_DAYS = 93;
const FINALIZE_BATCH_SIZE = 500;
const FINALIZE_MAX_PER_RUN = 5000;
/** Upper bound on ended shifts refreshed inline by one read request. */
const READ_FINALIZE_LIMIT = 100;

/** Punches closer than this to the first punch are treated as a repeated tap. */
const REPEAT_PUNCH_WINDOW_MS = 60 * 1000;

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  ATTENDANCE_STATUS,
  ATTENDANCE_STATUSES,
  PUNCH_TIMELINE_TYPE,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  MONTH_REGEX,
  MAX_CALCULATE_DAYS,
  MAX_QUERY_DAYS,
  FINALIZE_BATCH_SIZE,
  FINALIZE_MAX_PER_RUN,
  READ_FINALIZE_LIMIT,
  REPEAT_PUNCH_WINDOW_MS,
};
