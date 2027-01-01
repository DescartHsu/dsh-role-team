import { z } from 'zod'
import { readingSettings } from './reading.js'

export const clock = z.strictObject({
  lastAttemptAt: z.int().optional(),
  lastSuccessAt: z.int().optional(),
  nextRetryAt: z.int().optional(),
  failureCount: z.int().nonnegative().optional(),
})
export type Clock = z.infer<typeof clock>
export const jobId = z.string().regex(/^job-[a-z0-9-]{1,64}$/)
export const job = z.strictObject({
  id: jobId,
  goal: z.string().trim().min(2).max(480),
  minutes: z.int().min(15).max(43200),
  dailyAt: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  enabled: z.boolean(),
})
export const background = z.strictObject({
  idleMinutes: z.int().min(0).max(1440),
  studyMinutes: z.int().min(15).max(43200),
  timeoutSeconds: z.int().min(30).max(600),
  local: z.boolean(),
  reading: readingSettings.optional(),
  scanMinutes: z.int().min(1).max(1440),
  // Exact internationalized domains may be entered as ASCII punycode. No URL, credentials, paths or ports.
  domains: z.array(z.string().trim().toLowerCase().max(253)
    .regex(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/)).max(12),
  jobs: z.array(job).max(12).refine(rows => new Set(rows.map(j => j.id)).size === rows.length),
})
export type Background = z.infer<typeof background>
export function jobDue(job: Background['jobs'][number], clock?: Clock, now = Date.now()) {
  if (clock?.nextRetryAt) return clock.nextRetryAt
  if (!job.dailyAt) return clock?.lastSuccessAt ? clock.lastSuccessAt + job.minutes * 60000 : 0
  const [hours, minutes] = job.dailyAt.split(':').map(Number)
  const next = new Date(clock?.lastSuccessAt ?? now)
  next.setHours(hours, minutes, 0, 0)
  if (clock?.lastSuccessAt && next.getTime() <= clock.lastSuccessAt) next.setDate(next.getDate() + 1)
  return next.getTime()
}
export const defaultBackground: Background = {
  idleMinutes: 10, studyMinutes: 360, timeoutSeconds: 120, local: false, scanMinutes: 5, domains: [], jobs: [],
}
export const taskId = z.union([z.literal('study'), z.literal('index'), z.literal('reading'), jobId])
export const taskState = clock.extend({
  id: taskId, result: z.enum(['interrupted', 'error', 'success', 'partial', 'noWorkspace', 'missingModel']),
  summary: z.string().max(3000).optional(),
})
export type TaskState = z.infer<typeof taskState>

export const knowledgeHit = z.strictObject({
  source: z.string(), location: z.string(), text: z.string(), checked: z.number(),
  revision: z.string(), disputed: z.boolean(), kind: z.enum(['web', 'local']),
})
export type KnowledgeHit = z.infer<typeof knowledgeHit>
export const knowledgePage = z.strictObject({
  documents: z.number(), unique: z.number(), facts: z.number(), conflicts: z.number(), unreadable: z.number(),
  results: z.array(knowledgeHit),
  events: z.array(z.strictObject({ at: z.number(), kind: z.string(), text: z.string() })),
})
