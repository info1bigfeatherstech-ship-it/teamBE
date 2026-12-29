const { z } = require('zod');
const {
  MONTH_STATUSES,
  MONTH_REGEX,
  MIN_REASON_LENGTH,
  MAX_REASON_LENGTH,
} = require('../constants/months.constants');

const monthSchema = z
  .string()
  .regex(MONTH_REGEX, 'Month must be YYYY-MM');

const listSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    year: z.coerce.number().int().min(2000).max(2100).optional(),
    status: z.enum(MONTH_STATUSES).optional(),
  }),
});

const monthParamSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({ month: monthSchema }),
  query: z.object({}).optional(),
});

const closeSchema = z.object({
  body: z.object({
    note: z.string().trim().min(MIN_REASON_LENGTH).max(MAX_REASON_LENGTH).optional(),
  }),
  params: z.object({ month: monthSchema }),
  query: z.object({}).optional(),
});

const reopenSchema = z.object({
  body: z.object({
    reason: z
      .string()
      .trim()
      .min(MIN_REASON_LENGTH, `Reason must be at least ${MIN_REASON_LENGTH} characters`)
      .max(MAX_REASON_LENGTH, `Reason must be at most ${MAX_REASON_LENGTH} characters`),
  }),
  params: z.object({ month: monthSchema }),
  query: z.object({}).optional(),
});

module.exports = {
  listSchema,
  monthParamSchema,
  closeSchema,
  reopenSchema,
};
