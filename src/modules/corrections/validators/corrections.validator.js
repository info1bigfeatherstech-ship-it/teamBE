const { z } = require('zod');
const {
  CORRECTION_TYPES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  OFFSET_DATETIME_REGEX,
  MIN_REASON_LENGTH,
  MAX_REASON_LENGTH,
  REQUEST_STATUSES,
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

const requestTimeSchema = (label) =>
  z
    .string()
    .regex(OFFSET_DATETIME_REGEX, `${label} must be an ISO datetime with timezone, for example 2026-12-28T09:32:00+05:30`)
    .refine((value) => parsePunchedAt(value) !== null, `${label} is not a real datetime`)
    .nullable()
    .optional();

const requestIdParam = z.object({ id: uuidSchema('Correction request id') });

const noteSchema = z
  .string()
  .trim()
  .min(MIN_REASON_LENGTH, `Note must be at least ${MIN_REASON_LENGTH} characters`)
  .max(MAX_REASON_LENGTH, `Note must be at most ${MAX_REASON_LENGTH} characters`);

const createRequestSchema = z.object({
  body: z
    .object({
      shiftDate: dateSchema('shiftDate'),
      checkInAt: requestTimeSchema('checkInAt'),
      checkOutAt: requestTimeSchema('checkOutAt'),
      reason: reasonSchema,
    })
    .superRefine((body, ctx) => {
      if (!body.checkInAt && !body.checkOutAt) {
        ctx.addIssue({ code: 'custom', path: ['checkInAt'], message: 'checkInAt or checkOutAt is required' });
        return;
      }
      const checkIn = body.checkInAt && parsePunchedAt(body.checkInAt);
      const checkOut = body.checkOutAt && parsePunchedAt(body.checkOutAt);
      if (checkIn && checkOut && checkOut <= checkIn) {
        ctx.addIssue({ code: 'custom', path: ['checkOutAt'], message: 'checkOutAt must be after checkInAt' });
      }
    }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const requestListFields = {
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  status: z.enum(REQUEST_STATUSES, 'Status must be PENDING, APPROVED, REJECTED, or CANCELLED').optional(),
  from: dateSchema('from').optional(),
  to: dateSchema('to').optional(),
  sortBy: z.enum(SORTABLE_FIELDS).optional(),
  sortOrder: z.enum(SORT_ORDERS).optional(),
};

const requestListQuery = (fields) =>
  z.object(fields).refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: 'from cannot be after to',
    path: ['from'],
  });

const listRequestsSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: requestListQuery({
    ...requestListFields,
    employeeId: uuidSchema('Employee id').optional(),
    departmentId: uuidSchema('Department id').optional(),
  }),
});

const myRequestsSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: requestListQuery(requestListFields),
});

const requestIdSchema = z.object({
  body: z.object({}).optional(),
  params: requestIdParam,
  query: z.object({}).optional(),
});

const approveRequestSchema = z.object({
  body: z.object({ note: noteSchema.optional() }),
  params: requestIdParam,
  query: z.object({}).optional(),
});

const rejectRequestSchema = z.object({
  body: z.object({ note: noteSchema }),
  params: requestIdParam,
  query: z.object({}).optional(),
});

module.exports = {
  createRequestSchema,
  listRequestsSchema,
  myRequestsSchema,
  requestIdSchema,
  approveRequestSchema,
  rejectRequestSchema,
  addSchema,
  punchActionSchema,
  listSchema,
  myListSchema,
  correctionIdSchema,
};
