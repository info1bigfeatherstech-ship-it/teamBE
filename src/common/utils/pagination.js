const { APP_CONSTANTS } = require('../constants/app.constants');

function getPagination(query = {}) {
  const page = Math.max(Number(query.page) || APP_CONSTANTS.DEFAULT_PAGE, 1);
  const requestedSize = Number(query.pageSize) || APP_CONSTANTS.DEFAULT_PAGE_SIZE;
  const pageSize = Math.min(Math.max(requestedSize, 1), APP_CONSTANTS.MAX_PAGE_SIZE);
  const skip = (page - 1) * pageSize;

  return { page, pageSize, skip, take: pageSize };
}

function getPaginationMeta({ page, pageSize, total }) {
  return {
    page,
    pageSize,
    total,
    totalPages: Math.ceil(total / pageSize) || 0,
  };
}

module.exports = {
  getPagination,
  getPaginationMeta,
};
