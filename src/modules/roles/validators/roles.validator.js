const { z } = require('zod');
const { ROLE_CODE_REGEX, SORTABLE_FIELDS, SORT_ORDERS } = require('../constants/roles.constants');

const uuidParamSchema = z.object({
  id: z.string().uuid('Role id must be a valid UUID'),
});

const roleCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(ROLE_CODE_REGEX, 'Role code must start with a letter and contain only A-Z, 0-9, and underscore');

const createRoleSchema = z.object({
  body: z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(80),
    code: roleCodeSchema,
    description: z.string().trim().max(255).optional().nullable(),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateRoleSchema = z.object({
  body: z
    .object({
      name: z.string().trim().min(2).max(80).optional(),
      code: roleCodeSchema.optional(),
      description: z.string().trim().max(255).optional().nullable(),
      isActive: z.boolean().optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field is required to update a role',
    }),
  params: uuidParamSchema,
  query: z.object({}).optional(),
});

const roleIdSchema = z.object({
  body: z.object({}).optional(),
  params: uuidParamSchema,
  query: z.object({}).optional(),
});

const listRolesSchema = z.object({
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
  createRoleSchema,
  updateRoleSchema,
  roleIdSchema,
  listRolesSchema,
};
