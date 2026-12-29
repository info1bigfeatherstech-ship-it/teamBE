const { z } = require('zod');
const { PASSWORD_REGEX } = require('../../users/constants/users.constants');

const loginSchema = z.object({
  body: z.object({
    companyCode: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9_]{1,49}$/, 'Company code must be 2-50 letters, numbers, or underscore')
      .optional(),
    email: z.string().trim().email('Valid email is required').toLowerCase(),
    password: z.string().min(1, 'Password is required').max(72),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const changePasswordSchema = z.object({
  body: z
    .object({
      currentPassword: z.string().min(1, 'Current password is required').max(72),
      newPassword: z
        .string()
        .regex(PASSWORD_REGEX, 'Password must be 8-72 chars with upper, lower, and number'),
    })
    .refine((body) => body.currentPassword !== body.newPassword, {
      message: 'New password must be different from current password',
      path: ['newPassword'],
    }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

module.exports = {
  loginSchema,
  changePasswordSchema,
};
