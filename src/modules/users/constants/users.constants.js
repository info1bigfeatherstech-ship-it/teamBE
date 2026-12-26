const MODULE_NAME = 'users';
const ROUTE_PREFIX = '/users';
const SORTABLE_FIELDS = ['firstName', 'lastName', 'email', 'createdAt', 'updatedAt'];
const SORT_ORDERS = ['asc', 'desc'];
const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{8,72}$/;

module.exports = {
  MODULE_NAME,
  ROUTE_PREFIX,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  PASSWORD_REGEX,
};
