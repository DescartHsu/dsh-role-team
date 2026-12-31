import { z } from 'zod'
const path = z
  .string()
  .max(4096)
  .regex(/^[^\0\r\n]*$/)
export const filename = z
  .string()
  .regex(/^[a-zA-Z0-9_\u4e00-\u9fff][a-zA-Z0-9_\u4e00-\u9fff ().-]{0,150}\.rtbackup$/)
export const schedule = z.strictObject({
  frequency: z.enum(['off', 'daily', 'weekly']),
  time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/),
  day: z.int().min(0).max(6),
  folder: path,
  keep: z.int().min(1).max(90),
})
export type Schedule = z.infer<typeof schedule>
export const defaults: Schedule = { frequency: 'off', time: '22:00', day: 0, folder: '', keep: 7 }
const secret = z
  .string()
  .min(10)
  .max(256)
  .refine((s) => s.trim().length >= 10)
const scope = z.enum(['all', 'role', 'team'])
const source = { folder: path, file: filename, password: secret, copies: z.boolean().optional() }
export const request = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list'), folder: path }),
  z.strictObject({
    action: z.literal('save'),
    folder: path,
    password: secret,
    scope,
    id: z.string().max(128),
    identity: z.boolean(),
  }),
  z.strictObject({ action: z.literal('pause') }),
  z.strictObject({ action: z.literal('schedule'), settings: schedule, password: secret }),
  z.strictObject({ action: z.literal('inspect'), ...source }),
  z.strictObject({
    action: z.literal('restore'),
    ...source,
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    paths: z.array(z.strictObject({ from: path, to: path })).max(10000),
    confirm: z.literal(true),
    identity: z.boolean(),
  }),
])
export const preview = z.strictObject({
  created: z.string(),
  version: z.string(),
  roles: z.array(z.string()),
  teams: z.array(z.string()),
  sessions: z.int(),
  memories: z.int(),
  knowledge: z.int(),
  offices: z.int(),
  identities: z.int(),
  missing: z.int(),
  remote: z.int(),
  paths: z.array(z.strictObject({ from: path, to: path })),
  conflicts: z.array(z.string()),
  hash: z.string(),
})
export const codes = z.enum([
  'busy',
  'folder',
  'invalid',
  'size',
  'conflict',
  'path',
  'locked',
  'vault',
  'access',
  'damaged',
  'changed',
  'failure',
  'rollback',
  'identity',
  'version',
])
export type Code = z.infer<typeof codes>
export const response = z.strictObject({
  error: codes.optional(),
  preview: preview.optional(),
  saved: z.string().optional(),
  restored: z.boolean().optional(),
  catalog: z
    .strictObject({
      folder: z.string(),
      files: z.array(z.strictObject({ file: filename, bytes: z.number(), at: z.number() })),
      roles: z.array(z.strictObject({ id: z.string(), name: z.string() })),
      teams: z.array(z.strictObject({ id: z.string(), name: z.string() })),
      settings: schedule,
      last: z.string().optional(),
      issue: codes.optional(),
    })
    .optional(),
})
export type Request = z.infer<typeof request>
export type Reply = z.infer<typeof response>
export type Catalog = NonNullable<Reply['catalog']>
export type Plan = z.infer<typeof preview>
