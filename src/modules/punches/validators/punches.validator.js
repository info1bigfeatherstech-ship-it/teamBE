const { z } = require('zod');
const {
  EMPLOYEE_CODE_REGEX,
  DATE_ONLY_REGEX,
  OFFSET_DATETIME_REGEX,
  PUNCH_METHODS,
  FILTER_PUNCH_METHODS,
  FILTER_PUNCH_SOURCES,
  SELF_PUNCH_ACTIONS,
  SELF_PUNCH_SOURCES,
  API_PUNCH_SOURCES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
} = require('../constants/punches.constants');
const { isRealDate } = require('../../shifts/utils/shift-time');
const { parsePunchedAt } = require('../utils/punch-time');

const punchIdParamSchema = z.object({
  id: z.string().uuid('Punch id must be a valid UUID'),
});

const employeeCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    EMPLOYEE_CODE_REGEX,
    'Employee code must be 2-30 characters and contain only A-Z, 0-9, underscore, and hyphen'
  );

const punchedAtSchema = z
  .string()
  .regex(OFFSET_DATETIME_REGEX, 'punchedAt must be an ISO datetime with timezone, for example 2026-12-28T09:32:00+05:30')
  .refine((value) => parsePunchedAt(value) !== null, 'punchedAt is not a real datetime');

const optionalText = (label, max) =>
  z.string().trim().min(1, `${label} cannot be empty`).max(max, `${label} must be at most ${max} characters`).optional();

function assertSourceMethod(body, ctx) {
  if (!body.source || !body.method) {
    return;
  }

  if (body.source === 'MANUAL' && body.method !== 'MANUAL') {
    ctx.addIssue({
      code: 'custom',
      path: ['method'],
      message: 'A MANUAL punch must use method MANUAL',
    });
  }

  if (body.source !== 'MANUAL' && body.method === 'MANUAL') {
    ctx.addIssue({
      code: 'custom',
      path: ['method'],
      message: 'FINGERPRINT or FACE is required unless the punch source is MANUAL',
    });
  }
}

const createPunchSchema = z.object({
  body: z
    .object({
      employeeCode: employeeCodeSchema,
      punchedAt: punchedAtSchema,
      method: z.enum(PUNCH_METHODS, 'Method must be FINGERPRINT, FACE, or MANUAL'),
      source: z.enum(API_PUNCH_SOURCES, 'Source must be SIMULATOR or MANUAL until machine adapters are connected'),
      deviceId: optionalText('Device id', 80),
      siteId: optionalText('Site id', 80),
      vendor: optionalText('Vendor', 40),
      rawEventId: optionalText('Raw event id', 80),
    })
    .superRefine(assertSourceMethod),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const punchIdSchema = z.object({
  body: z.object({}).optional(),
  params: punchIdParamSchema,
  query: z.object({}).optional(),
});

const listFields = {
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  source: z.enum(FILTER_PUNCH_SOURCES, 'Source must be TERMINAL, MANUAL, SIMULATOR, WEB, or MOBILE').optional(),
  method: z.enum(FILTER_PUNCH_METHODS, 'Method must be FINGERPRINT, FACE, MANUAL, or SELF').optional(),
  isIgnored: z
    .enum(['true', 'false'])
    .optional()
    .transform((value) => (value === undefined ? undefined : value === 'true')),
  from: z
    .string()
    .regex(DATE_ONLY_REGEX, 'from must be YYYY-MM-DD')
    .refine(isRealDate, 'from is not a real date')
    .optional(),
  to: z
    .string()
    .regex(DATE_ONLY_REGEX, 'to must be YYYY-MM-DD')
    .refine(isRealDate, 'to is not a real date')
    .optional(),
  sortBy: z.enum(SORTABLE_FIELDS).optional(),
  sortOrder: z.enum(SORT_ORDERS).optional(),
};

const listQuery = (fields) =>
  z.object(fields).refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: 'from cannot be after to',
    path: ['from'],
  });

const listPunchesSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: listQuery({
    ...listFields,
    employeeId: z.string().uuid('Employee id must be a valid UUID').optional(),
    employeeCode: employeeCodeSchema.optional(),
  }),
});

const myPunchesSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: listQuery(listFields),
});

const myTodaySchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

// Strict so a client cannot send its own punch time or employee.
const selfPunchSchema = z.object({
  body: z.strictObject({
    action: z.enum(SELF_PUNCH_ACTIONS, 'Action must be CHECK_IN or CHECK_OUT'),
    source: z.enum(SELF_PUNCH_SOURCES, 'Source must be WEB or MOBILE'),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

module.exports = {
  createPunchSchema,
  punchIdSchema,
  listPunchesSchema,
  myPunchesSchema,
  myTodaySchema,
  selfPunchSchema,
};
