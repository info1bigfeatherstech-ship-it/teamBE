const { z } = require('zod');
const {
  DESIGNATION_CODE_REGEX,
  SORTABLE_FIELDS,
  SORT_ORDERS,
} = require('../constants/designations.constants');

const designationIdParamSchema = z.object({
  id: z.string().uuid('Designation id must be a valid UUID'),
});

// Repeated spaces are collapsed so "Sales  Manager" cannot duplicate "Sales Manager".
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
    DESIGNATION_CODE_REGEX,
    'Designation code must be 2-50 characters, start with a letter and contain only A-Z, 0-9, and underscore'
  );

const descriptionSchema = z
  .string()
  .trim()
  .max(255, 'Description must be at most 255 characters')
  .nullable();

const createDesignationSchema = z.object({
  body: z.object({
    name: nameSchema,
    code: codeSchema,
    description: descriptionSchema.optional(),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateDesignationSchema = z.object({
  body: z
    .object({
      name: nameSchema.optional(),
      code: codeSchema.optional(),
      description: descriptionSchema.optional(),
      isActive: z.boolean('isActive must be true or false').optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field is required to update a designation',
    }),
  params: designationIdParamSchema,
  query: z.object({}).optional(),
});

const designationIdSchema = z.object({
  body: z.object({}).optional(),
  params: designationIdParamSchema,
  query: z.object({}).optional(),
});

const listDesignationsSchema = z.object({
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

module.exports = {
  createDesignationSchema,
  updateDesignationSchema,
  designationIdSchema,
  listDesignationsSchema,
};
