const { z } = require('zod');
const {
  TASK_STATUSES,
  TASK_PRIORITIES,
  TASK_ASSIGN_SCOPES,
  PROJECT_SORTABLE_FIELDS,
  TASK_SORTABLE_FIELDS,
  SORT_ORDERS,
  DATE_ONLY_REGEX,
  MAX_ASSIGNEES,
  MAX_PROJECT_MEMBERS,
  MAX_TITLE_LENGTH,
  MAX_DESCRIPTION_LENGTH,
  MAX_COMMENT_LENGTH,
  MAX_PROOF_URL_LENGTH,
} = require('../constants/tasks.constants');
const { isRealDate } = require('../../shifts/utils/shift-time');
const { isSafeProofUrl } = require('../utils/proof-url');

const uuid = (label) => z.string().uuid(`${label} must be a valid UUID`);
const dateSchema = (label) =>
  z
    .string()
    .regex(DATE_ONLY_REGEX, `${label} must be YYYY-MM-DD`)
    .refine(isRealDate, `${label} is not a real date`);

const titleSchema = z
  .string()
  .transform((value) => value.trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(2, 'Title must be at least 2 characters').max(MAX_TITLE_LENGTH));

const descriptionSchema = z.string().trim().max(MAX_DESCRIPTION_LENGTH).nullable().optional();
const idParam = (label) => z.object({ id: uuid(label) });
const empty = {
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
};

const paginationQuery = {
  page: z.coerce.number().int().min(1).optional(),
  pageSize: z.coerce.number().int().min(1).max(100).optional(),
  sortOrder: z.enum(SORT_ORDERS).optional(),
};

const createProjectSchema = z.object({
  body: z.object({
    name: z
      .string()
      .transform((value) => value.trim().replace(/\s+/g, ' '))
      .pipe(z.string().min(2).max(120)),
    description: z.string().trim().max(500).nullable().optional(),
    managerEmployeeId: uuid('Manager employee id').optional(),
  }),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateProjectSchema = z.object({
  body: z
    .object({
      name: z
        .string()
        .transform((value) => value.trim().replace(/\s+/g, ' '))
        .pipe(z.string().min(2).max(120))
        .optional(),
      description: z.string().trim().max(500).nullable().optional(),
      isActive: z.boolean().optional(),
      managerEmployeeId: uuid('Manager employee id').optional(),
    })
    .refine((body) => Object.keys(body).length > 0, { message: 'At least one field is required to update a project' }),
  params: idParam('Project id'),
  query: z.object({}).optional(),
});

const listProjectsSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    ...paginationQuery,
    search: z.string().trim().max(80).optional(),
    isActive: z.enum(['true', 'false']).optional().transform((value) => (value === undefined ? undefined : value === 'true')),
    sortBy: z.enum(PROJECT_SORTABLE_FIELDS).optional(),
  }),
});

const createTaskBody = {
  title: titleSchema,
  description: descriptionSchema,
  projectId: uuid('Project id').nullable().optional(),
  priority: z.enum(TASK_PRIORITIES).optional(),
  startDate: dateSchema('startDate').nullable().optional(),
  dueDate: dateSchema('dueDate').nullable().optional(),
  assignScope: z.enum(TASK_ASSIGN_SCOPES).optional(),
  assigneeIds: z
    .array(uuid('Assignee id'))
    .max(MAX_ASSIGNEES)
    .refine((ids) => new Set(ids).size === ids.length, 'assigneeIds cannot contain duplicates')
    .optional(),
  departmentId: uuid('Department id').optional(),
};

function requireAssignees(body, ctx) {
  const scope = body.assignScope || (body.assigneeIds?.length ? 'USERS' : 'PERSONAL');
  if (scope === 'USERS' && (!body.assigneeIds || body.assigneeIds.length === 0)) {
    ctx.addIssue({ code: 'custom', path: ['assigneeIds'], message: 'assigneeIds is required when assignScope is USERS' });
  }
  if (scope === 'DEPARTMENT' && !body.departmentId) {
    ctx.addIssue({ code: 'custom', path: ['departmentId'], message: 'departmentId is required when assignScope is DEPARTMENT' });
  }
  // Whether TEAM needs a project depends on the caller's role, so the service decides that.
  if (scope === 'TEAM' && !body.projectId && body.assigneeIds?.length) {
    ctx.addIssue({
      code: 'custom',
      path: ['assigneeIds'],
      message: 'TEAM assigns everyone. Use assignScope USERS to choose specific people',
    });
  }
  if (scope !== 'DEPARTMENT' && body.departmentId) {
    ctx.addIssue({ code: 'custom', path: ['departmentId'], message: 'departmentId is only allowed when assignScope is DEPARTMENT' });
  }
  if (body.startDate && body.dueDate && body.dueDate < body.startDate) {
    ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'dueDate cannot be before startDate' });
  }
}

const createTaskSchema = z.object({
  body: z.object(createTaskBody).superRefine(requireAssignees),
  params: z.object({}).optional(),
  query: z.object({}).optional(),
});

const updateTaskSchema = z.object({
  body: z
    .object({
      title: titleSchema.optional(),
      description: descriptionSchema,
      projectId: uuid('Project id').nullable().optional(),
      priority: z.enum(TASK_PRIORITIES).optional(),
      startDate: dateSchema('startDate').nullable().optional(),
      dueDate: dateSchema('dueDate').nullable().optional(),
    })
    .refine((body) => Object.keys(body).length > 0, { message: 'At least one field is required to update a task' })
    .superRefine((body, ctx) => {
      if (body.startDate && body.dueDate && body.dueDate < body.startDate) {
        ctx.addIssue({ code: 'custom', path: ['dueDate'], message: 'dueDate cannot be before startDate' });
      }
    }),
  params: idParam('Task id'),
  query: z.object({}).optional(),
});

const listTasksSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z
    .object({
      ...paginationQuery,
      search: z.string().trim().max(80).optional(),
      status: z.enum(TASK_STATUSES).optional(),
      priority: z.enum(TASK_PRIORITIES).optional(),
      assigneeId: uuid('Assignee id').optional(),
      projectId: uuid('Project id').optional(),
      departmentId: uuid('Department id').optional(),
      dueFrom: dateSchema('dueFrom').optional(),
      dueTo: dateSchema('dueTo').optional(),
      overdue: z.enum(['true', 'false']).optional().transform((value) => (value === undefined ? undefined : value === 'true')),
      sortBy: z.enum(TASK_SORTABLE_FIELDS).optional(),
    })
    .refine((query) => !query.dueFrom || !query.dueTo || query.dueFrom <= query.dueTo, {
      message: 'dueFrom cannot be after dueTo',
      path: ['dueFrom'],
    }),
});

const progressSchema = z.object({
  body: z.object({
    status: z.enum(['TODO', 'IN_PROGRESS', 'BLOCKED', 'DONE']).optional(),
    progressPercent: z.coerce.number().int().min(0).max(100).optional(),
  }).refine((body) => body.status !== undefined || body.progressPercent !== undefined, {
    message: 'status or progressPercent is required',
  }),
  params: idParam('Task id'),
  query: z.object({}).optional(),
});

const assigneeSchema = z.object({
  body: z.object({
    employeeId: uuid('Employee id'),
  }),
  params: idParam('Task id'),
  query: z.object({}).optional(),
});

const assigneeIdSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({
    id: uuid('Task id'),
    employeeId: uuid('Employee id'),
  }),
  query: z.object({}).optional(),
});

const checklistCreateSchema = z.object({
  body: z.object({
    title: z.string().trim().min(1).max(200),
  }),
  params: idParam('Task id'),
  query: z.object({}).optional(),
});

const checklistUpdateSchema = z.object({
  body: z
    .object({
      title: z.string().trim().min(1).max(200).optional(),
      isDone: z.boolean().optional(),
    })
    .refine((body) => Object.keys(body).length > 0, { message: 'At least one field is required to update a checklist item' }),
  params: z.object({
    id: uuid('Task id'),
    itemId: uuid('Checklist item id'),
  }),
  query: z.object({}).optional(),
});

const commentSchema = z.object({
  body: z.object({
    body: z.string().trim().min(1).max(MAX_COMMENT_LENGTH),
  }),
  params: idParam('Task id'),
  query: z.object({}).optional(),
});

const proofSchema = z.object({
  body: z.object({
    url: z
      .string()
      .trim()
      .max(MAX_PROOF_URL_LENGTH)
      .refine(isSafeProofUrl, 'url must be an http or https link'),
    label: z.string().trim().max(160).nullable().optional(),
  }),
  params: idParam('Task id'),
  query: z.object({}).optional(),
});

const proofIdSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({
    id: uuid('Task id'),
    proofId: uuid('Proof id'),
  }),
  query: z.object({}).optional(),
});

const taskIdSchema = z.object({
  body: z.object({}).optional(),
  params: idParam('Task id'),
  query: z.object({}).optional(),
});

const projectIdSchema = z.object({
  body: z.object({}).optional(),
  params: idParam('Project id'),
  query: z.object({}).optional(),
});

const getStatusSchema = z.object(empty);

const listAssigneesSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    projectId: uuid('Project id').optional(),
  }),
});

const addProjectLeadSchema = z.object({
  body: z.object({
    employeeId: uuid('Employee id'),
  }),
  params: idParam('Project id'),
  query: z.object({}).optional(),
});

const projectLeadIdSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({
    id: uuid('Project id'),
    employeeId: uuid('Employee id'),
  }),
  query: z.object({}).optional(),
});

const addProjectMemberSchema = z.object({
  body: z
    .object({
      employeeId: uuid('Employee id').optional(),
      employeeIds: z
        .array(uuid('Employee id'))
        .min(1, 'employeeIds must include at least one employee')
        .max(MAX_PROJECT_MEMBERS, `A request cannot add more than ${MAX_PROJECT_MEMBERS} members`)
        .refine((ids) => new Set(ids).size === ids.length, 'employeeIds cannot contain duplicates')
        .optional(),
      // Omitted or null places the members directly under the project manager.
      leadEmployeeId: uuid('Team lead employee id').nullable().optional(),
    })
    .superRefine((body, ctx) => {
      const hasSingle = Boolean(body.employeeId);
      const hasMany = Array.isArray(body.employeeIds);
      if (hasSingle === hasMany) {
        ctx.addIssue({
          code: 'custom',
          path: ['employeeIds'],
          message: 'Send exactly one of employeeId or employeeIds',
        });
      }
    }),
  params: idParam('Project id'),
  query: z.object({}).optional(),
});

const updateProjectMemberSchema = z.object({
  body: z.object({
    // Required here so an empty body cannot move a member by accident. Null means the project manager.
    leadEmployeeId: uuid('Team lead employee id').nullable(),
  }),
  params: z.object({
    id: uuid('Project id'),
    employeeId: uuid('Employee id'),
  }),
  query: z.object({}).optional(),
});

const projectMemberIdSchema = projectLeadIdSchema;

module.exports = {
  createProjectSchema,
  updateProjectSchema,
  listProjectsSchema,
  createTaskSchema,
  updateTaskSchema,
  listTasksSchema,
  progressSchema,
  assigneeSchema,
  assigneeIdSchema,
  checklistCreateSchema,
  checklistUpdateSchema,
  commentSchema,
  proofSchema,
  proofIdSchema,
  taskIdSchema,
  projectIdSchema,
  getStatusSchema,
  listAssigneesSchema,
  addProjectLeadSchema,
  projectLeadIdSchema,
  addProjectMemberSchema,
  updateProjectMemberSchema,
  projectMemberIdSchema,
};
