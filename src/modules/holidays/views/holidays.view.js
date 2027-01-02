const { formatDateOnly, weekdayOf } = require('../../shifts/utils/shift-time');

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function person(user) {
  return user ? { id: user.id, fullName: `${user.firstName} ${user.lastName}`.trim() } : null;
}

function one(record) {
  const date = formatDateOnly(record.date);
  return {
    id: record.id,
    date,
    weekdayName: WEEKDAY_NAMES[weekdayOf(date)],
    name: record.name,
    description: record.description,
    createdBy: person(record.createdBy),
    updatedBy: person(record.updatedBy),
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

function many(records = []) {
  return records.map(one);
}

/** Only ADMIN and HR write holidays, so the per-employee impact is safe to return here. */
function changed({ holiday, impact }) {
  return { ...one(holiday), impact };
}

function status(payload) {
  return { module: payload.module, persistence: payload.persistence };
}

module.exports = { one, many, changed, status };
