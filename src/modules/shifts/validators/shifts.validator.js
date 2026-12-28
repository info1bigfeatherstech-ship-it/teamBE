const { z } = require('zod');
const {
  SHIFT_CODE_REGEX,
  TIME_REGEX,
  DATE_ONLY_REGEX,
  SORTABLE_FIELDS,
  SORT_ORDERS,
} = require('../constants/shifts.constants');
const { isRealDate, shiftLengthMinutes } = require('../utils/shift-time');

const shiftIdParamSchema = z.object({
  id: z.string().uuid('Shift id must be a valid UUID'),
});

const nameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(2, 'Name must be at least 2 characters')
      .max(80, 'Name must be at most 80 characters')
  );

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    SHIFT_CODE_REGEX,
    'Shift code must be 2-50 characters, start with a letter and contain only A-Z, 0-9, and underscore'
  );

const timeSchema = z.string().regex(TIME_REGEX, 'Time must be HH:mm, from 00:00 to 23:59');

const dateSchema = z
  .string()
  .regex(DATE_ONLY_REGEX, 'Date must be YYYY-MM-DD')
  .refine(isRealDate, 'Date is not a real date');

const weeklyOffSchema = z
  .array(z.number().int().min(0).max(6), 'Weekly off days must be numbers from 0 to 6')
  .max(6, 'A shift cannot have all 7 days as weekly off')
  .refine((days) => new Set(days).size === days.length, 'Weekly off days cannot repeat');

const shiftFields = {
  name: nameSchema,
  code: codeSchema,
  description: z.string().trim().max(255, 'Description must be at most 255 characters').nullable(),
  startTime: timeSchema,
  endTime: timeSchema,
  graceMinutes: z.number().int().min(0).max(180, 'Grace cannot be more than 180 minutes'),
  breakMinutes: z.number().int().min(0).max(180, 'Break cannot be more than 180 minutes'),
  weeklyOffDays: weeklyOffSchema,
};

function assertShiftWindow(body, ctx) {
  if (!body.startTime || !body.endTime) {
    return;
  }

  if (body.startTime === body.endTime) {
    ctx.addIssue({
      code: 'custom',
      path: ['endTime'],
      message: 'End time must be different from start time',
    });
    return;
  }

  const length = shiftLengthMinutes(body.startTime, body.endTime);
  if (body.breakMinutes !== undefined && body.breakMinutes >= length) {
    ctx.addIssue({
      code: 'custom',
      path: ['breakMinutes'],
      message: 'Break must be shorter than the shift',
    });
  }
}

const createShiftSchema = z.object({
  body: z
    .object({
      name: shiftFields.name,
      code: shiftFields.code,
      description: shiftFields.description.optional(),
      startTime: shiftFields.startTime,
      endTime: shiftFields.endTime,
      graceMinutes: shiftFields.graceMinutes.optional().default(0),
      breakMinutes: shiftFields.breakMinutes.optional().default(0),
      weeklyOffDays: shiftFields.weeklyOffDays.optional().default([]),
    })
    .superRefine(assertShiftWindow),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateShiftSchema = z.object({
  body: z
    .object({
      name: shiftFields.name.optional(),
      code: shiftFields.code.optional(),
      description: shiftFields.description.optional(),
      startTime: shiftFields.startTime.optional(),
      endTime: shiftFields.endTime.optional(),
      graceMinutes: shiftFields.graceMinutes.optional(),
      breakMinutes: shiftFields.breakMinutes.optional(),
      weeklyOffDays: shiftFields.weeklyOffDays.optional(),
      isActive: z.boolean('isActive must be true or false').optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field is required to update a shift',
    })
    .superRefine(assertShiftWindow),
  params: shiftIdParamSchema,
  query: z.object({}).optional(),
});

const shiftIdSchema = z.object({
  body: z.object({}).optional(),
  params: shiftIdParamSchema,
  query: z.object({}).optional(),
});

const listShiftsSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    search: z.string().trim().max(80).optional(),
    isActive: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    sortBy: z.enum(SORTABLE_FIELDS).optional(),
    sortOrder: z.enum(SORT_ORDERS).optional(),
  }),
});

const assignShiftSchema = z.object({
  body: z.object({
    employeeId: z.string().uuid('Employee id must be a valid UUID'),
    shiftId: z.string().uuid('Shift id must be a valid UUID'),
    effectiveFrom: dateSchema,
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const listAssignmentsSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    employeeId: z.string().uuid('Employee id must be a valid UUID').optional(),
    shiftId: z.string().uuid('Shift id must be a valid UUID').optional(),
  }),
});

const currentShiftSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({
    employeeId: z.string().uuid('Employee id must be a valid UUID'),
  }),
  query: z.object({
    date: dateSchema.optional(),
  }),
});

module.exports = {
  createShiftSchema,
  updateShiftSchema,
  shiftIdSchema,
  listShiftsSchema,
  assignShiftSchema,
  listAssignmentsSchema,
  currentShiftSchema,
};
