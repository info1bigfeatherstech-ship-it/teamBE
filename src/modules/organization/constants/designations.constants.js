const SORTABLE_FIELDS = ['name', 'code', 'createdAt', 'updatedAt'];
const SORT_ORDERS = ['asc', 'desc'];

const DESIGNATION_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,49}$/;

module.exports = {
  SORTABLE_FIELDS,
  SORT_ORDERS,
  DESIGNATION_CODE_REGEX,
};
