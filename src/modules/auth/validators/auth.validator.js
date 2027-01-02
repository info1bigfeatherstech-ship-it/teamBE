const { z } = require('zod');
const { PASSWORD_REGEX } = require('../../users/constants/users.constants');

const companyCodeField = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9_]{1,49}$/, 'Company code must be 2-50 letters, numbers, or underscore')
  .optional();

const emailField = z.string().trim().email('Valid email is required').toLowerCase();

const newPasswordField = z
  .string()
  .regex(PASSWORD_REGEX, 'Password must be 8-72 chars with upper, lower, and number');

const loginSchema = z.object({
  body: z.object({
    companyCode: companyCodeField,
    email: emailField,
    password: z.string().min(1, 'Password is required').max(72),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const changePasswordSchema = z.object({
  body: z
    .object({
      currentPassword: z.string().min(1, 'Current password is required').max(72),
      newPassword: newPasswordField,
    })
    .refine((body) => body.currentPassword !== body.newPassword, {
      message: 'New password must be different from current password',
      path: ['newPassword'],
    }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const forgotPasswordSchema = z.object({
  body: z.object({
    companyCode: companyCodeField,
    email: emailField,
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const resetPasswordSchema = z.object({
  body: z.object({
    // Format is checked by the service so every bad token gets the same answer.
    token: z.string().min(1, 'Reset token is required').max(512, 'Reset token is too long'),
    newPassword: newPasswordField,
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

module.exports = {
  loginSchema,
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
};
