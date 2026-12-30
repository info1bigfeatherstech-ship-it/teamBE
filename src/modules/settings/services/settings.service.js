const settingsModel = require('../models/settings.model');
const settingsConstants = require('../constants/settings.constants');
const { NotFoundError, ConflictError, ValidationError } = require('../../../common/errors/AppError');
const { isValidTimeZone } = require('../../../common/utils/timezone');
const { requireCompanyId, getCompanyId } = require('../../../common/tenant/context');
const logger = require('../../../config/logger');

function fieldError(field, message) {
  return new ValidationError('Validation failed', { formErrors: [], fieldErrors: { [field]: [message] } });
}

function amount(value) {
  return value == null ? 0 : Number(value);
}

function toAttendancePolicy(settings) {
  return {
    fullDayPercent: settings.attendanceFullDayPercent,
    halfDayPercent: settings.attendanceHalfDayPercent,
    shortDayEnabled: settings.attendanceShortDayEnabled === true,
    shortDayPercent: settings.attendanceShortDayPercent,
    shortDayCredit: amount(settings.attendanceShortDayCredit),
    breakRule: settings.attendanceBreakRule,
    repeatPunchMinutes: settings.attendanceRepeatPunchMinutes,
    singlePunchStatus: settings.attendanceSinglePunchStatus,
  };
}

function toLeavePolicy(settings) {
  return {
    halfDayEnabled: settings.leaveHalfDayEnabled !== false,
    shortEnabled: settings.leaveShortEnabled === true,
    hourlyEnabled: settings.leaveHourlyEnabled === true,
    halfDayCharge: amount(settings.leaveHalfDayCharge),
    shortCharge: amount(settings.leaveShortCharge),
    hourlyMaxHours: amount(settings.leaveHourlyMaxHours),
  };
}

class SettingsService {
  async getStatus() {
    return settingsModel.getStatus(settingsConstants.MODULE_NAME);
  }

  async getOrCreateCurrent() {
    const current = await settingsModel.findCurrent();
    if (current) {
      return current;
    }

    const companyId = requireCompanyId();
    try {
      const created = await settingsModel.createDefaults(companyId);
      logger.info('Created missing company settings', { companyId });
      return created;
    } catch (error) {
      if (error?.code === 'P2002' || error?.statusCode === 409) {
        const existing = await settingsModel.findCurrent();
        if (existing) {
          return existing;
        }
      }
      throw error;
    }
  }

  async getCurrent() {
    return this.getOrCreateCurrent();
  }

  async getOrCreateForCompany(companyId) {
    const existing = await settingsModel.findByCompanyId(companyId);
    if (existing) {
      return existing;
    }
    try {
      return await settingsModel.createDefaults(companyId);
    } catch (error) {
      const created = await settingsModel.findByCompanyId(companyId);
      if (created) {
        return created;
      }
      throw error;
    }
  }

  async loadSettings(companyId) {
    const targetId = getCompanyId() || companyId;
    let settings = targetId ? await settingsModel.findByCompanyId(targetId) : await settingsModel.findCurrent();
    if (!settings && targetId) {
      settings = await this.getOrCreateForCompany(targetId);
    }
    if (!settings) {
      throw new ConflictError('Company settings are not configured');
    }
    return settings;
  }

  async getAttendancePolicy(companyId) {
    return toAttendancePolicy(await this.loadSettings(companyId));
  }

  async getLeavePolicy(companyId) {
    return toLeavePolicy(await this.loadSettings(companyId));
  }

  async isLeaveHalfDayEnabled(companyId) {
    return (await this.getLeavePolicy(companyId)).halfDayEnabled;
  }

  async updateCurrent(payload) {
    const current = await this.getOrCreateCurrent();
    const nextFull = payload.attendanceFullDayPercent ?? current.attendanceFullDayPercent;
    const nextHalf = payload.attendanceHalfDayPercent ?? current.attendanceHalfDayPercent;
    const nextShort = payload.attendanceShortDayPercent ?? current.attendanceShortDayPercent;
    const nextHalfCharge = payload.leaveHalfDayCharge ?? amount(current.leaveHalfDayCharge);
    const nextShortCharge = payload.leaveShortCharge ?? amount(current.leaveShortCharge);

    if (payload.timezone !== undefined && !isValidTimeZone(payload.timezone)) {
      throw fieldError('timezone', `Timezone '${payload.timezone}' is not valid`);
    }
    if (nextHalf >= nextFull) {
      throw fieldError('attendanceHalfDayPercent', 'Half-day percent must be below the full-day percent');
    }
    if (nextShort >= nextHalf) {
      throw fieldError('attendanceShortDayPercent', 'Short-day percent must be below the half-day percent');
    }
    if (nextShortCharge > nextHalfCharge) {
      throw fieldError('leaveShortCharge', 'Short-leave charge cannot be more than the half-day charge');
    }

    const updated = await settingsModel.updateCurrent(payload);
    if (!updated) {
      throw new NotFoundError('Company settings not found');
    }

    logger.info('Company settings updated', {
      companyId: updated.companyId,
      fields: Object.keys(payload),
    });
    return updated;
  }
}

module.exports = new SettingsService();
