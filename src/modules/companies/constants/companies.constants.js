const MODULE_NAME = 'companies';
const ROUTE_PREFIX = '/companies';
const DEFAULT_COMPANY_CODE = 'TEAMCENTRO';
const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const SORTABLE_FIELDS = ['name', 'code', 'createdAt', 'updatedAt'];
const SORT_ORDERS = ['asc', 'desc'];
const COMPANY_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,49}$/;

const DEFAULT_LEAVE_TYPES = [
  { name: 'Casual Leave', code: 'CL', description: 'Short personal leave', isPaid: true, allowHalfDay: true, allowShortLeave: true, allowHourlyLeave: true },
  { name: 'Sick Leave', code: 'SL', description: 'Leave for illness', isPaid: true, allowHalfDay: true, allowShortLeave: false, allowHourlyLeave: false },
  { name: 'Earned Leave', code: 'EL', description: 'Planned earned leave', isPaid: true, allowHalfDay: true, allowShortLeave: false, allowHourlyLeave: false },
  { name: 'Leave Without Pay', code: 'LWP', description: 'Unpaid leave', isPaid: false, allowHalfDay: true, allowShortLeave: false, allowHourlyLeave: false },
];

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  DEFAULT_COMPANY_CODE,
  DEFAULT_TIMEZONE,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  COMPANY_CODE_REGEX,
  DEFAULT_LEAVE_TYPES,
};
