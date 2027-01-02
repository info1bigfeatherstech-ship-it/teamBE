const { z } = require('zod');
const {
  PAYROLL_DAY_BASES,
  ATTENDANCE_BREAK_RULES,
  ATTENDANCE_SINGLE_PUNCH_STATUSES,
} = require('../constants/settings.constants');

const percentSchema = z.coerce
  .number()
  .int('Percent must be a whole number')
  .min(1, 'Percent must be at least 1')
  .max(100, 'Percent must be at most 100');

const chargeSchema = z.coerce
  .number()
  .min(0.25, 'Charge must be at least 0.25')
  .max(1, 'Charge must be at most 1')
  .refine((value) => Number.isInteger(value * 4), 'Charge must be in 0.25 steps');

const timezoneSchema = z
  .string()
  .trim()
  .min(1, 'Timezone is required')
  .max(64, 'Timezone must be at most 64 characters');

const updateSettingsSchema = z.object({
  body: z
    .object({
      timezone: timezoneSchema.optional(),
      attendanceFullDayPercent: percentSchema.optional(),
      attendanceHalfDayPercent: percentSchema.optional(),
      attendanceShortDayEnabled: z.boolean().optional(),
      attendanceShortDayPercent: percentSchema.optional(),
      attendanceShortDayCredit: z.coerce
        .number()
        .min(0.25, 'Short-day credit must be at least 0.25')
        .max(1, 'Short-day credit must be at most 1')
        .refine((value) => Number.isInteger(value * 4), 'Short-day credit must be in 0.25 steps')
        .optional(),
      attendanceBreakRule: z.enum(ATTENDANCE_BREAK_RULES).optional(),
      attendanceRepeatPunchMinutes: z.coerce.number().int().min(0).max(15).optional(),
      attendanceSinglePunchStatus: z.enum(ATTENDANCE_SINGLE_PUNCH_STATUSES).optional(),
      attendanceSelfCheckInEnabled: z.boolean().optional(),
      leaveHalfDayEnabled: z.boolean().optional(),
      leaveShortEnabled: z.boolean().optional(),
      leaveHourlyEnabled: z.boolean().optional(),
      leaveHalfDayCharge: chargeSchema.optional(),
      leaveShortCharge: chargeSchema.optional(),
      leaveHourlyMaxHours: z.coerce.number().min(0.5).max(12).optional(),
      payrollDayBasis: z.enum(PAYROLL_DAY_BASES).optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one setting is required',
    }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const getSettingsSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

module.exports = {
  updateSettingsSchema,
  getSettingsSchema,
};
