const { z } = require('zod');

const listSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({}).optional(),
  query: z.object({
    page: z.coerce.number().int().min(1).max(100000).optional(),
    pageSize: z.coerce.number().int().min(1).max(100).optional(),
    unread: z
      .enum(['true', 'false'], { error: 'unread must be true or false' })
      .transform((value) => value === 'true')
      .optional(),
  }),
});

const idSchema = z.object({
  body: z.object({}).optional(),
  params: z.object({ id: z.string().uuid('Notification id must be a valid UUID') }),
  query: z.object({}).optional(),
});

module.exports = { listSchema, idSchema };
