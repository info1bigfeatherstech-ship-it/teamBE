const { z } = require('zod');
const { PASSWORD_REGEX } = require('../../users/constants/users.constants');
const {
  COMPANY_CODE_REGEX,
  SORTABLE_FIELDS,
  SORT_ORDERS,
} = require('../constants/companies.constants');

const companyIdParamSchema = z.object({
  id: z.string().uuid('Company id must be a valid UUID'),
});

const nameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'Name must be at least 2 characters').max(120, 'Name must be at most 120 characters'));

const codeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    COMPANY_CODE_REGEX,
    'Company code must be 2-50 characters, start with a letter and contain only A-Z, 0-9, and underscore'
  );

const timezoneSchema = z
  .string()
  .trim()
  .min(1, 'Timezone is required')
  .max(64, 'Timezone must be at most 64 characters');

const personNameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(1, 'Name is required').max(80, 'Name must be at most 80 characters'));

const createCompanySchema = z.object({
  body: z.object({
    name: nameSchema,
    code: codeSchema,
    timezone: timezoneSchema.optional(),
    admin: z.object({
      email: z.string().trim().email('Valid email is required').toLowerCase(),
      firstName: personNameSchema,
      lastName: personNameSchema,
      password: z
        .string()
        .regex(PASSWORD_REGEX, 'Password must be 8-72 chars with upper, lower, and number'),
    }),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateCompanySchema = z.object({
  body: z
    .object({
      name: nameSchema.optional(),
      timezone: timezoneSchema.optional(),
      isActive: z.boolean('isActive must be true or false').optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field is required to update a company',
    }),
  params: companyIdParamSchema,
  query: z.object({}).optional(),
});

const companyIdSchema = z.object({
  body: z.object({}).optional(),
  params: companyIdParamSchema,
  query: z.object({}).optional(),
});

const listCompaniesSchema = z.object({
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

const myCompanySchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

module.exports = {
  createCompanySchema,
  updateCompanySchema,
  companyIdSchema,
  listCompaniesSchema,
  myCompanySchema,
};
