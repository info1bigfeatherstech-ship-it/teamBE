const monthsModel = require('../models/months.model');
const monthsView = require('../views/months.view');
const monthsConstants = require('../constants/months.constants');
const { monthRange } = require('../../attendance/utils/attendance-calculator');
const { todayInCompany } = require('../../shifts/utils/shift-time');
const { ConflictError } = require('../../../common/errors/AppError');
const logger = require('../../../config/logger');
const { publish } = require('../../../common/events/domain-events');
const { getCompanyId } = require('../../../common/tenant/context');

function monthEnded(month, today = todayInCompany()) {
  return monthRange(month).to < today;
}

function displayStatus(record, month, today = todayInCompany()) {
  if (record?.status === 'CLOSED') {
    return 'CLOSED';
  }
  return monthEnded(month, today) ? 'READY' : 'OPEN';
}

function blockerTotal(blockers) {
  return (
    blockers.pendingLeaves.count +
    blockers.pendingCorrectionRequests.count +
    blockers.inProgressDays.count +
    blockers.missingPunches.count +
    blockers.missingShifts.count
  );
}

class MonthsService {
  async getStatus() {
    return monthsModel.getStatus(monthsConstants.MODULE_NAME);
  }

  present(month, record, blockers = null) {
    return {
      month,
      status: displayStatus(record, month),
      storedStatus: record?.status || 'OPEN',
      from: monthRange(month).from,
      to: monthRange(month).to,
      closeNote: record?.closeNote || null,
      closedAt: record?.closedAt || null,
      closedBy: record?.closedBy || null,
      reopenReason: record?.reopenReason || null,
      reopenedAt: record?.reopenedAt || null,
      reopenedBy: record?.reopenedBy || null,
      blockers,
    };
  }

  async list(query = {}) {
    const year = query.year || Number(todayInCompany().slice(0, 4));
    const stored = await monthsModel.findMany({ year, status: query.status === 'CLOSED' ? 'CLOSED' : undefined });
    const byMonth = new Map(stored.map((row) => [row.month, row]));
    const items = [];
    for (let index = 1; index <= 12; index += 1) {
      const month = `${year}-${String(index).padStart(2, '0')}`;
      const record = byMonth.get(month) || null;
      const item = this.present(month, record);
      if (!query.status || item.status === query.status) {
        items.push(item);
      }
    }
    return items;
  }

  async getByMonth(month) {
    const record = await monthsModel.findByMonth(month);
    const blockers = record?.status === 'CLOSED' ? null : await monthsModel.collectBlockers(month);
    return this.present(month, record, blockers);
  }

  async close(month, { note }, actor) {
    if (!monthEnded(month)) {
      throw new ConflictError('A month can be closed only after it has ended');
    }

    const current = await monthsModel.findByMonth(month);
    if (current?.status === 'CLOSED') {
      throw new ConflictError('This month is already closed');
    }

    const calculated = await monthsModel.recalculateMonth(month);
    if (calculated.recordsChanged > 0) {
      await publish({
        type: 'attendance.changed',
        companyId: getCompanyId(),
        entityId: null,
        employeeId: null,
        actorUserId: actor.id,
        data: { ...monthRange(month), reason: 'MONTH_CLOSE_RECALCULATION', recordsChanged: calculated.recordsChanged },
      });
    }
    if (calculated.failedEmployeeIds.length > 0) {
      throw new ConflictError('Attendance recalculation failed for some employees', {
        failedEmployeeIds: calculated.failedEmployeeIds,
      });
    }

    const blockers = await monthsModel.collectBlockers(month);
    if (blockerTotal(blockers) > 0) {
      throw new ConflictError('This month still has blockers', { blockers: monthsView.blockers(blockers) });
    }

    const result = await monthsModel.closeMonth({ month, note, actorId: actor.id });
    if (result.status === 'already_closed') {
      throw new ConflictError('This month is already closed');
    }
    if (result.status === 'blocked') {
      throw new ConflictError('This month still has blockers', {
        blockers: monthsView.blockers(await monthsModel.collectBlockers(month)),
      });
    }

    logger.info('Attendance month closed', { month, actorId: actor.id });
    return this.present(month, result.month);
  }

  async reopen(month, { reason }, actor) {
    const result = await monthsModel.reopenMonth({ month, reason, actorId: actor.id });
    if (result.status === 'not_closed') {
      throw new ConflictError('Only a closed month can be reopened');
    }
    logger.info('Attendance month reopened', { month, actorId: actor.id });
    return this.present(month, result.month, await monthsModel.collectBlockers(month));
  }
}

module.exports = new MonthsService();
