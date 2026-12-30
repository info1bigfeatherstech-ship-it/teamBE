const { z } = require('zod');
const {
  LEAVE_DAY_PARTS,
  LEAVE_REQUEST_STATUSES,
  TYPE_SORTABLE_FIELDS,
  REQUEST_SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  LEAVE_CODE_REGEX,
  MIN_REASON_LENGTH,
  MAX_REASON_LENGTH,
} = require('../constants/leaves.constants');
const { isRealDate } = require('../../shifts/utils/shift-time');

const uuid = (label) => z.string().uuid(`${label} must be a valid UUID`);
const dateSchema = (label) =>
  z
    .string()
    .regex(DATE_ONLY_REGEX, `${label} must be YYYY-MM-DD`)
    .refine(isRealDate, `${label} is not a real date`);

const nameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'Name must be at least 2 characters').max(80, 'Name must be at most 80 characters'));

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(LEAVE_CODE_REGEX, 'Leave type code must be 2-50 characters, start with a letter and contain only A-Z, 0-9, and underscore');

const reasonSchema = z
  .string()
  .trim()
  .min(MIN_REASON_LENGTH, `Reason must be at least ${MIN_REASON_LENGTH} characters`)
  .max(MAX_REASON_LENGTH, `Reason must be at most ${MAX_REASON_LENGTH} characters`);

const noteSchema = z.string().trim().min(MIN_REASON_LENGTH).max(MAX_REASON_LENGTH);

const idParam = (label) => z.object({ id: uuid(label) });

const createTypeSchema = z.object({
  body: z.object({
    name: nameSchema,
    code: codeSchema,
    description: z.string().trim().max(255).nullable().optional(),
    isPaid: z.boolean().optional(),
    allowHalfDay: z.boolean().optional(),
    allowShortLeave: z.boolean().optional(),
    allowHourlyLeave: z.boolean().optional(),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateTypeSchema = z.object({
  body: z
    .object({
      name: nameSchema.optional(),
      code: codeSchema.optional(),
      description: z.string().trim().max(255).nullable().optional(),
      isPaid: z.boolean().optional(),
      allowHalfDay: z.boolean().optional(),
      allowShortLeave: z.boolean().optional(),
      allowHourlyLeave: z.boolean().optional(),
      isActive: z.boolean().optional(),
    })
    .refine((body) => Object.keys(body).length > 0, { message: 'At least one field is required to update a leave type' }),
  params: idParam('Leave type id'),
  query: z.object({}).optional(),
});

const typeIdSchema = z.object({
  body: z.object({}).optional(),
  params: idParam('Leave type id'),
  query: z.object({}).optional(),
});

const listTypesSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    search: z.string().trim().max(80).optional(),
    isActive: z.enum(['true', 'false']).optional().transform((value) => (value === undefined ? undefined : value === 'true')),
    sortBy: z.enum(TYPE_SORTABLE_FIELDS).optional(),
    sortOrder: z.enum(SORT_ORDERS).optional(),
  }),
});

const yearSchema = z.coerce.number().int().min(2000).max(2100);

const balanceQuerySchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    employeeId: uuid('Employee id'),
    year: yearSchema,
  }),
});

const ownBalanceQuerySchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    year: yearSchema,
  }),
});

const setBalanceSchema = z.object({
  body: z.object({
    employeeId: uuid('Employee id'),
    leaveTypeId: uuid('Leave type id'),
    year: yearSchema,
    allocated: z.coerce
      .number()
      .min(0)
      .max(366)
      .refine((value) => Number.isInteger(value * 4), 'Allocated days must be in 0.25-day steps'),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const requestBody = {
  leaveTypeId: uuid('Leave type id'),
  from: dateSchema('from'),
  to: dateSchema('to'),
  dayPart: z.enum(LEAVE_DAY_PARTS, 'dayPart must be FULL, FIRST_HALF, SECOND_HALF, SHORT, or HOURLY').optional(),
  hours: z.coerce.number().positive('hours must be greater than 0').max(12).optional(),
  reason: reasonSchema,
};

function requireHoursForHourly(body, ctx) {
  if ((body.dayPart || 'FULL') === 'HOURLY' && body.hours === undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['hours'],
      message: 'hours is required for hourly leave',
    });
  }
  if ((body.dayPart || 'FULL') !== 'HOURLY' && body.hours !== undefined) {
    ctx.addIssue({
      code: 'custom',
      path: ['hours'],
      message: 'hours is only allowed for hourly leave',
    });
  }
}

const createOwnSchema = z.object({
  body: z.object(requestBody).superRefine(requireHoursForHourly),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const createRequestSchema = z.object({
  body: z
    .object({
      employeeId: uuid('Employee id'),
      ...requestBody,
    })
    .superRefine(requireHoursForHourly),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const listFields = {
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  leaveTypeId: uuid('Leave type id').optional(),
  status: z.enum(LEAVE_REQUEST_STATUSES).optional(),
  from: dateSchema('from').optional(),
  to: dateSchema('to').optional(),
  sortBy: z.enum(REQUEST_SORTABLE_FIELDS).optional(),
  sortOrder: z.enum(SORT_ORDERS).optional(),
};

const listSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z
    .object({
      ...listFields,
      employeeId: uuid('Employee id').optional(),
      departmentId: uuid('Department id').optional(),
    })
    .refine((query) => !query.from || !query.to || query.from <= query.to, {
      message: 'from cannot be after to',
      path: ['from'],
    }),
});

const myListSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object(listFields).refine((query) => !query.from || !query.to || query.from <= query.to, {
    message: 'from cannot be after to',
    path: ['from'],
  }),
});

const requestIdSchema = z.object({
  body: z.object({}).optional(),
  params: idParam('Leave request id'),
  query: z.object({}).optional(),
});

const approveSchema = z.object({
  body: z.object({ note: noteSchema.optional() }),
  params: idParam('Leave request id'),
  query: z.object({}).optional(),
});

const rejectSchema = z.object({
  body: z.object({ note: noteSchema }),
  params: idParam('Leave request id'),
  query: z.object({}).optional(),
});

module.exports = {
  createTypeSchema,
  updateTypeSchema,
  typeIdSchema,
  listTypesSchema,
  balanceQuerySchema,
  ownBalanceQuerySchema,
  setBalanceSchema,
  createOwnSchema,
  createRequestSchema,
  listSchema,
  myListSchema,
  requestIdSchema,
  approveSchema,
  rejectSchema,
};
