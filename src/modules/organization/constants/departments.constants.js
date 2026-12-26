const SORTABLE_FIELDS = ['name', 'code', 'createdAt', 'updatedAt'];
const SORT_ORDERS = ['asc', 'desc'];

const DEPARTMENT_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,49}$/;

module.exports = {
  SORTABLE_FIELDS,
  SORT_ORDERS,
  DEPARTMENT_CODE_REGEX,
};
