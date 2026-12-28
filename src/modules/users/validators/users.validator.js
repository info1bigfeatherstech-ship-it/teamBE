const { z } = require('zod');
const { PASSWORD_REGEX, SORTABLE_FIELDS, SORT_ORDERS } = require('../constants/users.constants');

const uuidParamSchema = z.object({
  id: z.string().uuid('User id must be a valid UUID'),
});

const passwordSchema = z
  .string()
  .regex(PASSWORD_REGEX, 'Password must be 8-72 chars with upper, lower, and number');

const createUserSchema = z.object({
  body: z.object({
    email: z.string().trim().email().max(160, 'Email must be at most 160 characters').toLowerCase(),
    password: passwordSchema,
    firstName: z.string().trim().min(2).max(80),
    lastName: z.string().trim().min(2).max(80),
    roleId: z.string().uuid('Role id must be a valid UUID'),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateUserSchema = z.object({
  body: z
    .object({
      email: z.string().trim().email().max(160, 'Email must be at most 160 characters').toLowerCase().optional(),
      firstName: z.string().trim().min(2).max(80).optional(),
      lastName: z.string().trim().min(2).max(80).optional(),
      roleId: z.string().uuid().optional(),
      isActive: z.boolean().optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field is required to update a user',
    }),
  params: uuidParamSchema,
  query: z.object({}).optional(),
});

const resetPasswordSchema = z.object({
  body: z.object({
    temporaryPassword: passwordSchema,
  }),
  params: uuidParamSchema,
  query: z.object({}).optional(),
});

const userIdSchema = z.object({
  body: z.object({}).optional(),
  params: uuidParamSchema,
  query: z.object({}).optional(),
});

const listUsersSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    search: z.string().trim().max(80).optional(),
    roleId: z.string().uuid().optional(),
    linked: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    isActive: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    sortBy: z.enum(SORTABLE_FIELDS).optional(),
    sortOrder: z.enum(SORT_ORDERS).optional(),
  }),
});

module.exports = {
  createUserSchema,
  updateUserSchema,
  resetPasswordSchema,
  userIdSchema,
  listUsersSchema,
};
