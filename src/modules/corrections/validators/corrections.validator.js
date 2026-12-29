const { z } = require('zod');
const {
  CORRECTION_TYPES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  OFFSET_DATETIME_REGEX,
  MIN_REASON_LENGTH,
  MAX_REASON_LENGTH,
} = require('../constants/corrections.constants');
const { isRealDate } = require('../../shifts/utils/shift-time');
const { parsePunchedAt } = require('../../punches/utils/punch-time');

const uuidSchema = (label) => z.string().uuid(`${label} must be a valid UUID`);

const reasonSchema = z
  .string()
  .trim()
  .min(MIN_REASON_LENGTH, `Reason must be at least ${MIN_REASON_LENGTH} characters`)
  .max(MAX_REASON_LENGTH, `Reason must be at most ${MAX_REASON_LENGTH} characters`);

const punchedAtSchema = z
  .string()
  .regex(OFFSET_DATETIME_REGEX, 'punchedAt must be an ISO datetime with timezone, for example 2026-12-28T09:32:00+05:30')
  .refine((value) => parsePunchedAt(value) !== null, 'punchedAt is not a real datetime');

const dateSchema = (label) =>
  z
    .string()
    .regex(DATE_ONLY_REGEX, `${label} must be YYYY-MM-DD`)
    .refine(isRealDate, `${label} is not a real date`);

const idParamSchema = z.object({
  id: uuidSchema('Correction id'),
});

const addSchema = z.object({
  body: z.object({
    employeeId: uuidSchema('Employee id'),
    punchedAt: punchedAtSchema,
    reason: reasonSchema,
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const punchActionSchema = z.object({
  body: z.object({
    punchId: uuidSchema('Punch id'),
    reason: reasonSchema,
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const listSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z
    .object({
      page: z.coerce.number().int().min(1).optional(),
      pageSize: z.coerce.number().int().min(1).max(100).optional(),
      employeeId: uuidSchema('Employee id').optional(),
      punchId: uuidSchema('Punch id').optional(),
      type: z.enum(CORRECTION_TYPES, 'Type must be ADD, IGNORE, or RESTORE').optional(),
      from: dateSchema('from').optional(),
      to: dateSchema('to').optional(),
      sortBy: z.enum(SORTABLE_FIELDS).optional(),
      sortOrder: z.enum(SORT_ORDERS).optional(),
    })
    .refine((query) => !query.from || !query.to || query.from <= query.to, {
      message: 'from cannot be after to',
      path: ['from'],
    }),
});

const myListSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z
    .object({
      page: z.coerce.number().int().min(1).optional(),
      pageSize: z.coerce.number().int().min(1).max(100).optional(),
      type: z.enum(CORRECTION_TYPES, 'Type must be ADD, IGNORE, or RESTORE').optional(),
      from: dateSchema('from').optional(),
      to: dateSchema('to').optional(),
      sortBy: z.enum(SORTABLE_FIELDS).optional(),
      sortOrder: z.enum(SORT_ORDERS).optional(),
    })
    .refine((query) => !query.from || !query.to || query.from <= query.to, {
      message: 'from cannot be after to',
      path: ['from'],
    }),
});

const correctionIdSchema = z.object({
  body: z.object({}).optional(),
  params: idParamSchema,
  query: z.object({}).optional(),
});

module.exports = {
  addSchema,
  punchActionSchema,
  listSchema,
  myListSchema,
  correctionIdSchema,
};
