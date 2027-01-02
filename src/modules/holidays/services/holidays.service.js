const holidaysModel = require('../models/holidays.model');
const { MODULE_NAME, MAX_QUERY_DAYS } = require('../constants/holidays.constants');
const settingsService = require('../../settings/services/settings.service');
const { daysInRange } = require('../../attendance/utils/attendance-calculator');
const { todayInCompany, formatDateOnly } = require('../../shifts/utils/shift-time');
const { NotFoundError, ValidationError, ForbiddenError, UnauthorizedError } = require('../../../common/errors/AppError');
const { requireCompanyId } = require('../../../common/tenant/context');
const logger = require('../../../config/logger');

function assertCanWrite(actor) {
  if (!actor?.id) {
    throw new UnauthorizedError('Authentication required');
  }
  if (!['ADMIN', 'HR'].includes(actor.roleCode)) {
    throw new ForbiddenError('You do not have permission to perform this action');
  }
}

function logChange(message, { holiday, impact }, actor) {
  logger.info(message, {
    holidayId: holiday.id,
    companyId: holiday.companyId,
    date: formatDateOnly(holiday.date),
    name: holiday.name,
    actorId: actor.id,
    attendanceDaysUpdated: impact.attendanceDaysUpdated,
    leaveRequestsAdjusted: impact.leaveRequestsAdjusted,
    leaveRequestsCancelled: impact.leaveRequestsCancelled,
  });
}

class HolidaysService {
  async getStatus() {
    return holidaysModel.getStatus(MODULE_NAME);
  }

  async list({ year, from, to } = {}) {
    const selectedYear = year || Number(todayInCompany().slice(0, 4));
    const range = from && to ? { from, to } : { from: `${selectedYear}-01-01`, to: `${selectedYear}-12-31` };
    if (daysInRange(range.from, range.to) > MAX_QUERY_DAYS) {
      throw new ValidationError('Validation failed', {
        formErrors: [],
        fieldErrors: { to: [`Date range cannot be more than ${MAX_QUERY_DAYS} days`] },
      });
    }
    const items = await holidaysModel.findMany(range.from, range.to);
    return { items, meta: { ...range, total: items.length } };
  }

  async getById(id) {
    const holiday = await holidaysModel.findById(id);
    if (!holiday) {
      throw new NotFoundError('Holiday not found');
    }
    return holiday;
  }

  async create(payload, actor) {
    assertCanWrite(actor);
    const policy = await settingsService.getAttendancePolicy(requireCompanyId());
    const result = await holidaysModel.create({ ...payload, actorId: actor.id, policy });
    logChange('Holiday created', result, actor);
    return result;
  }

  async update(id, payload, actor) {
    assertCanWrite(actor);
    const policy = await settingsService.getAttendancePolicy(requireCompanyId());
    const result = await holidaysModel.update(id, { ...payload, actorId: actor.id, policy });
    logChange('Holiday updated', result, actor);
    return result;
  }

  async remove(id, actor) {
    assertCanWrite(actor);
    const policy = await settingsService.getAttendancePolicy(requireCompanyId());
    const result = await holidaysModel.remove(id, { actorId: actor.id, policy });
    logChange('Holiday deleted', result, actor);
    return result;
  }
}

module.exports = new HolidaysService();
