const { z } = require('zod');
const {
  EMPLOYEE_CODE_REGEX,
  PHONE_REGEX,
  DATE_ONLY_REGEX,
  EMPLOYMENT_TYPES,
  SORTABLE_FIELDS,
  SORT_ORDERS,
} = require('../constants/employees.constants');
const { IMPORT_FORMATS } = require('../constants/employee-import.constants');
const { PASSWORD_REGEX } = require('../../users/constants/users.constants');

const employeeIdParamSchema = z.object({
  id: z.string().uuid('Employee id must be a valid UUID'),
});

const nameSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(
    z
      .string()
      .min(2, 'Must be at least 2 characters')
      .max(80, 'Must be at most 80 characters')
  );

const employeeCodeSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    EMPLOYEE_CODE_REGEX,
    'Employee code must be 2-30 characters and contain only A-Z, 0-9, underscore, and hyphen'
  );

const emailSchema = z
  .string()
  .trim()
  .email('Valid email is required')
  .max(160, 'Email must be at most 160 characters')
  .toLowerCase();

const phoneSchema = z
  .string()
  .trim()
  .regex(PHONE_REGEX, 'Phone must be 10-15 digits, optionally starting with +')
  .nullable();

function isRealDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

const dateOfJoiningSchema = z
  .string()
  .regex(DATE_ONLY_REGEX, 'Date of joining must be YYYY-MM-DD')
  .refine(isRealDate, 'Date of joining is not a real date');

const uuidSchema = (label) => z.string().uuid(`${label} must be a valid UUID`);

const loginSchema = z.object({
  roleId: uuidSchema('Role id').optional(),
  password: z.string().regex(PASSWORD_REGEX, 'Password must be 8-72 chars with upper, lower, and number'),
});

const createEmployeeSchema = z.object({
  body: z.object({
    employeeCode: employeeCodeSchema,
    firstName: nameSchema,
    lastName: nameSchema,
    email: emailSchema,
    phone: phoneSchema.optional(),
    departmentId: uuidSchema('Department id'),
    designationId: uuidSchema('Designation id'),
    reportingManagerId: uuidSchema('Reporting manager id').nullable().optional(),
    dateOfJoining: dateOfJoiningSchema,
    employmentType: z.enum(EMPLOYMENT_TYPES, 'Employment type must be FULL_TIME, PART_TIME, CONTRACT, or INTERN'),
    login: loginSchema.optional(),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateEmployeeSchema = z.object({
  body: z
    .object({
      employeeCode: employeeCodeSchema.optional(),
      firstName: nameSchema.optional(),
      lastName: nameSchema.optional(),
      email: emailSchema.optional(),
      phone: phoneSchema.optional(),
      departmentId: uuidSchema('Department id').optional(),
      designationId: uuidSchema('Designation id').optional(),
      reportingManagerId: uuidSchema('Reporting manager id').nullable().optional(),
      dateOfJoining: dateOfJoiningSchema.optional(),
      employmentType: z.enum(EMPLOYMENT_TYPES, 'Employment type must be FULL_TIME, PART_TIME, CONTRACT, or INTERN').optional(),
      isActive: z.boolean('isActive must be true or false').optional(),
    })
    .refine((body) => Object.keys(body).length > 0, {
      message: 'At least one field is required to update an employee',
    }),
  params: employeeIdParamSchema,
  query: z.object({}).optional(),
});

const createLoginSchema = z.object({
  body: loginSchema,
  params: employeeIdParamSchema,
  query: z.object({}).optional(),
});

const linkLoginSchema = z.object({
  body: z.object({
    userId: uuidSchema('User id'),
  }),
  params: employeeIdParamSchema,
  query: z.object({}).optional(),
});

const employeeIdSchema = z.object({
  body: z.object({}).optional(),
  params: employeeIdParamSchema,
  query: z.object({}).optional(),
});

const listEmployeesSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    page: z.coerce.number().int().min(1).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    search: z.string().trim().max(80).optional(),
    departmentId: uuidSchema('Department id').optional(),
    designationId: uuidSchema('Designation id').optional(),
    isActive: z
      .enum(['true', 'false'])
      .optional()
      .transform((value) => (value === undefined ? undefined : value === 'true')),
    sortBy: z.enum(SORTABLE_FIELDS).optional(),
    sortOrder: z.enum(SORT_ORDERS).optional(),
  }),
});

const importTemplateSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    format: z.enum(IMPORT_FORMATS, 'format must be xlsx or csv').default('xlsx'),
  }),
});

const importEmployeesSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    dryRun: z
      .enum(['true', 'false'], 'dryRun must be true or false')
      .optional()
      .transform((value) => value === 'true'),
  }),
});

module.exports = {
  importTemplateSchema,
  importEmployeesSchema,
  createEmployeeSchema,
  updateEmployeeSchema,
  createLoginSchema,
  linkLoginSchema,
  employeeIdSchema,
  listEmployeesSchema,
};
