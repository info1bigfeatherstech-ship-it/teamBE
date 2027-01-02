const { resolveTeamScope, scopeRecords } = require('../../../common/security/team-scope');
const shiftsModel = require('../models/shifts.model');
const shiftsConstants = require('../constants/shifts.constants');
const {
  crossesMidnight,
  shiftLengthMinutes,
  todayInCompany,
  weekdayOf,
  formatDateOnly,
} = require('../utils/shift-time');
const { NotFoundError, ConflictError } = require('../../../common/errors/AppError');
const { getPagination, getPaginationMeta } = require('../../../common/utils/pagination');

const TIMING_FIELDS = ['startTime', 'endTime', 'graceMinutes', 'breakMinutes', 'weeklyOffDays'];

class ShiftsService {
  async getStatus() {
    return shiftsModel.getStatus(shiftsConstants.MODULE_NAME);
  }

  async assertUnique({ name, code }, ownId = null) {
    if (code !== undefined) {
      const sameCode = await shiftsModel.findByCode(code);
      if (sameCode && sameCode.id !== ownId) {
        throw new ConflictError(`Shift code '${code}' already exists`);
      }
    }

    if (name !== undefined) {
      const sameName = await shiftsModel.findByName(name);
      if (sameName && sameName.id !== ownId) {
        throw new ConflictError(`Shift name '${name}' already exists`);
      }
    }
  }

  buildTiming(startTime, endTime, breakMinutes) {
    if (startTime === endTime) {
      throw new ConflictError('End time must be different from start time');
    }

    const length = shiftLengthMinutes(startTime, endTime);
    if (breakMinutes >= length) {
      throw new ConflictError('Break must be shorter than the shift');
    }

    return {
      startTime,
      endTime,
      crossesMidnight: crossesMidnight(startTime, endTime),
    };
  }

  async createShift(payload) {
    await this.assertUnique(payload);
    const timing = this.buildTiming(payload.startTime, payload.endTime, payload.breakMinutes);

    return shiftsModel.create({
      name: payload.name,
      code: payload.code,
      description: payload.description || null,
      ...timing,
      graceMinutes: payload.graceMinutes,
      breakMinutes: payload.breakMinutes,
      weeklyOffDays: [...payload.weeklyOffDays].sort((a, b) => a - b),
    });
  }

  async getShiftById(id) {
    const shift = await shiftsModel.findById(id);
    if (!shift) {
      throw new NotFoundError('Shift not found');
    }
    return shift;
  }

  async listShifts(query = {}) {
    const pagination = getPagination(query);
    const where = {};

    if (typeof query.isActive === 'boolean') {
      where.isActive = query.isActive;
    }

    if (query.search) {
      const search = query.search.replace(/[\\%_]/g, '\\$&');
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { code: { contains: search, mode: 'insensitive' } },
      ];
    }

    const { items, total } = await shiftsModel.findMany({
      where,
      skip: pagination.skip,
      take: pagination.take,
      orderBy: [{ [query.sortBy || 'name']: query.sortOrder || 'asc' }, { id: 'asc' }],
    });

    return {
      items,
      meta: getPaginationMeta({
        page: pagination.page,
        pageSize: pagination.pageSize,
        total,
      }),
    };
  }

  async updateShift(id, payload) {
    await this.getShiftById(id);
    await this.assertUnique(payload, id);

    const weeklyOffDays = payload.weeklyOffDays && [...payload.weeklyOffDays].sort((a, b) => a - b);
    const next = { ...payload, weeklyOffDays };

    const result = await shiftsModel.updateLocked(id, todayInCompany(), (shift, assignmentCount) => {
      const timingChanged = TIMING_FIELDS.some(
        (field) => next[field] !== undefined && JSON.stringify(next[field]) !== JSON.stringify(shift[field])
      );
      if (timingChanged && assignmentCount > 0) {
        throw new ConflictError(
          'Shift timing cannot change after it has been assigned. Create a new shift instead.'
        );
      }

      const timing = timingChanged
        ? {
            ...this.buildTiming(
              payload.startTime || shift.startTime,
              payload.endTime || shift.endTime,
              payload.breakMinutes ?? shift.breakMinutes
            ),
            graceMinutes: payload.graceMinutes ?? shift.graceMinutes,
            breakMinutes: payload.breakMinutes ?? shift.breakMinutes,
            weeklyOffDays: weeklyOffDays ?? shift.weeklyOffDays,
          }
        : {};

      return {
        ...(payload.name !== undefined ? { name: payload.name } : {}),
        ...(payload.code !== undefined ? { code: payload.code } : {}),
        ...(payload.description !== undefined ? { description: payload.description || null } : {}),
        ...timing,
        ...(payload.isActive !== undefined ? { isActive: payload.isActive } : {}),
      };
    });

    if (result.status === 'missing') {
      throw new NotFoundError('Shift not found');
    }
    if (result.status === 'in_use') {
      throw new ConflictError('Shift is assigned to an active employee and cannot be deactivated');
    }
    return result.shift;
  }

  async deactivateShift(id) {
    const result = await shiftsModel.deactivateIfUnused(id, todayInCompany());

    if (result.status === 'missing') {
      throw new NotFoundError('Shift not found');
    }
    if (result.status === 'inactive') {
      throw new ConflictError('Shift is already inactive');
    }
    if (result.status === 'in_use') {
      throw new ConflictError('Shift is assigned to an active employee and cannot be deactivated');
    }

    return result.shift;
  }

  async assignShift(payload) {
    const result = await shiftsModel.assign(payload);

    if (result.status === 'employee_missing') {
      throw new NotFoundError('Employee not found');
    }
    if (result.status === 'shift_missing') {
      throw new NotFoundError('Shift not found');
    }
    if (result.status === 'employee_inactive') {
      throw new ConflictError('Cannot assign a shift to an inactive employee');
    }
    if (result.status === 'shift_inactive') {
      throw new ConflictError('Cannot assign an inactive shift');
    }
    if (result.status === 'before_joining') {
      throw new ConflictError('Shift cannot start before the employee joining date');
    }
    if (result.status === 'not_after_current') {
      throw new ConflictError('New shift must start after the current shift start date');
    }
    if (result.status === 'same_shift') {
      throw new ConflictError('Employee is already on this shift');
    }
    if (result.status === 'punches_exist') {
      throw new ConflictError('Punches are already recorded on or after this date. Choose a later start date.');
    }
    if (result.status === 'conflict') {
      throw new ConflictError('Employee already has a shift assignment for this period');
    }

    return result.assignment;
  }

  async listAssignments(query = {}, actor) {
    const scope = await resolveTeamScope(actor);
    const pagination = getPagination(query);
    const where = {};

    if (query.employeeId) {
      where.employeeId = query.employeeId;
    }
    if (query.shiftId) {
      where.shiftId = query.shiftId;
    }

    const { items, total } = await shiftsModel.findAssignments({
      where: scopeRecords(where, scope),
      skip: pagination.skip,
      take: pagination.take,
    });

    return {
      items,
      meta: getPaginationMeta({
        page: pagination.page,
        pageSize: pagination.pageSize,
        total,
      }),
    };
  }

  async getShiftForEmployee(employeeId, date = todayInCompany(), actor) {
    const employee = await shiftsModel.findEmployeeById(employeeId, await resolveTeamScope(actor));
    if (!employee) {
      throw new NotFoundError('Employee not found');
    }

    const assignment = await shiftsModel.findAssignmentOnDate(employeeId, date);

    if (!assignment) {
      throw new NotFoundError('No shift is assigned to this employee on this date');
    }

    const weekday = weekdayOf(date);
    return {
      date,
      weekday,
      isWeeklyOff: assignment.shift.weeklyOffDays.includes(weekday),
      holiday: await shiftsModel.findHolidayOnDate(date),
      assignment,
    };
  }

  formatAssignmentDate(assignment) {
    return {
      ...assignment,
      effectiveFrom: formatDateOnly(assignment.effectiveFrom),
      effectiveTo: formatDateOnly(assignment.effectiveTo),
    };
  }
}

module.exports = new ShiftsService();
