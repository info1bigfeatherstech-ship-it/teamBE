const { z } = require('zod');
const { isRealDate } = require('../../shifts/utils/shift-time');
const {
  DATE_ONLY_REGEX,
  MIN_YEAR,
  MAX_YEAR,
  MIN_NAME_LENGTH,
  MAX_NAME_LENGTH,
  MAX_DESCRIPTION_LENGTH,
} = require('../constants/holidays.constants');

// Control characters, including NUL, cannot be stored or displayed safely.
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const noControlChars = (value) => !CONTROL_CHARS.test(value);

const dateSchema = (label) =>
  z
    .string()
    .regex(DATE_ONLY_REGEX, `${label} must be YYYY-MM-DD`)
    .refine(isRealDate, `${label} is not a real date`)
    .refine((value) => {
      const year = Number(value.slice(0, 4));
      return year >= MIN_YEAR && year <= MAX_YEAR;
    }, `${label} must be between ${MIN_YEAR} and ${MAX_YEAR}`);

const nameSchema = z
  .string()
  .refine(noControlChars, 'Name contains invalid characters')
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(MIN_NAME_LENGTH, `Name must be at least ${MIN_NAME_LENGTH} characters`)
      .max(MAX_NAME_LENGTH, `Name must be at most ${MAX_NAME_LENGTH} characters`)
  );

const descriptionSchema = z
  .string()
  .refine(noControlChars, 'Description contains invalid characters')
  .trim()
  .max(MAX_DESCRIPTION_LENGTH, `Description must be at most ${MAX_DESCRIPTION_LENGTH} characters`)
  .transform((value) => value || null)
  .nullable();

const empty = z.object({}).optional();
const idParam = z.object({ id: z.string().uuid('Holiday id must be a valid UUID') });

const createSchema = z.object({
  body: z.strictObject({
    date: dateSchema('date'),
    name: nameSchema,
    description: descriptionSchema.optional(),
  }),
  params: empty,
  query: empty,
});

const updateSchema = z.object({
  body: z
    .strictObject({
      date: dateSchema('date').optional(),
      name: nameSchema.optional(),
      description: descriptionSchema.optional(),
    })
    .refine((body) => Object.values(body).some((value) => value !== undefined), {
      message: 'At least one field is required to update a holiday',
    }),
  params: idParam,
  query: empty,
});

const holidayIdSchema = z.object({ body: empty, params: idParam, query: empty });

const listSchema = z.object({
  body: empty,
  params: empty,
  query: z
    .object({
      year: z.coerce.number().int().min(MIN_YEAR).max(MAX_YEAR).optional(),
      from: dateSchema('from').optional(),
      to: dateSchema('to').optional(),
    })
    .refine((query) => Boolean(query.from) === Boolean(query.to), { message: 'from and to must be sent together' })
    .refine((query) => !(query.year && (query.from || query.to)), { message: 'Send either year or from and to' })
    .refine((query) => !query.from || !query.to || query.from <= query.to, {
      message: 'from cannot be after to',
      path: ['from'],
    }),
});

module.exports = { createSchema, updateSchema, holidayIdSchema, listSchema };
