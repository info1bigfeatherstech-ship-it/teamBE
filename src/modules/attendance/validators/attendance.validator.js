const { z } = require('zod');
const {
  ATTENDANCE_STATUSES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  MONTH_REGEX,
  MAX_CALCULATE_DAYS,
  MAX_QUERY_DAYS,
} = require('../constants/attendance.constants');
const { isRealDate, todayInCompany } = require('../../shifts/utils/shift-time');
const { daysInRange } = require('../utils/attendance-calculator');

const uuid = (label) => z.string().uuid(`${label} must be a valid UUID`);

const dateSchema = z
  .string()
  .regex(DATE_ONLY_REGEX, 'Date must be YYYY-MM-DD')
  .refine(isRealDate, 'Date is not a real date');

const monthSchema = z.string().regex(MONTH_REGEX, 'Month must be YYYY-MM');

const pageFields = {
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
};

const listFields = {
  ...pageFields,
  from: dateSchema.optional(),
  to: dateSchema.optional(),
  status: z.enum(ATTENDANCE_STATUSES, `Status must be one of ${ATTENDANCE_STATUSES.join(', ')}`).optional(),
  sortBy: z.enum(SORTABLE_FIELDS).optional(),
  sortOrder: z.enum(SORT_ORDERS).optional(),
};

const summaryFields = {
  month: monthSchema.optional(),
  from: dateSchema.optional(),
  to: dateSchema.optional(),
};

function checkRange(maxDays) {
  return (value, ctx) => {
    if (!value.from || !value.to || !isRealDate(value.from) || !isRealDate(value.to)) {
      return;
    }
    if (value.from > value.to) {
      ctx.addIssue({ code: 'custom', path: ['from'], message: 'from cannot be after to' });
    } else if (daysInRange(value.from, value.to) > maxDays) {
      ctx.addIssue({ code: 'custom', path: ['to'], message: `Date range cannot be more than ${maxDays} days` });
    }
  };
}

function checkSummary(value, ctx) {
  if (value.month && (value.from || value.to)) {
    ctx.addIssue({ code: 'custom', path: ['month'], message: 'Send either month or from and to' });
    return;
  }
  if (Boolean(value.from) !== Boolean(value.to)) {
    ctx.addIssue({
      code: 'custom',
      path: [value.from ? 'to' : 'from'],
      message: 'from and to must be sent together',
    });
    return;
  }
  checkRange(MAX_QUERY_DAYS)(value, ctx);
}

function querySchema(query) {
  return z.object({
    body: z.object({}).optional(),
    params: z.object({}).optional(),
    query,
  });
}

const calculateSchema = z.object({
  body: z
    .object({
      from: dateSchema,
      to: dateSchema.optional(),
      employeeId: uuid('Employee id').optional(),
      departmentId: uuid('Department id').optional(),
    })
    .superRefine((body, ctx) => {
      const today = todayInCompany();
      if (body.from > today) {
        ctx.addIssue({ code: 'custom', path: ['from'], message: 'Attendance cannot be calculated for a future date' });
      }
      if (body.to && body.to > today) {
        ctx.addIssue({ code: 'custom', path: ['to'], message: 'Attendance cannot be calculated for a future date' });
      }
      if (body.employeeId && body.departmentId) {
        ctx.addIssue({ code: 'custom', path: ['departmentId'], message: 'Send either employeeId or departmentId' });
      }
      checkRange(MAX_CALCULATE_DAYS)(body, ctx);
    }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const listSchema = querySchema(
  z
    .object({
      ...listFields,
      employeeId: uuid('Employee id').optional(),
      departmentId: uuid('Department id').optional(),
    })
    .superRefine(checkRange(MAX_QUERY_DAYS))
);

const myListSchema = querySchema(z.object(listFields).superRefine(checkRange(MAX_QUERY_DAYS)));

const summarySchema = querySchema(
  z
    .object({
      ...pageFields,
      ...summaryFields,
      employeeId: uuid('Employee id').optional(),
      departmentId: uuid('Department id').optional(),
    })
    .superRefine(checkSummary)
);

const mySummarySchema = querySchema(z.object(summaryFields).superRefine(checkSummary));

const attendanceIdSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({ id: uuid('Attendance id') }),
  query: z.object({}).optional(),
});

module.exports = {
  calculateSchema,
  listSchema,
  myListSchema,
  summarySchema,
  mySummarySchema,
  attendanceIdSchema,
};
