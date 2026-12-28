import { z } from 'zod'

export const studyTopic = z.string().trim().min(2).max(120).regex(/^[^\r\n\0]+$/)
export const studySettings = z.strictObject({ enabled: z.boolean() })
const finding = z.strictObject({
  fact: z.string().min(1).max(480),
  sources: z.array(z.strictObject({
    url: z.url({ protocol: /^https?$/ }).max(1600),
    quote: z.string().min(8).max(180),
  })).min(1).max(3),
  at: z.int(),
})
export const studyNote = finding.extend({
  topic: studyTopic,
  previous: finding.optional(),
  disputed: z.boolean().optional(),
})
export const studyRecord = studySettings.extend({
  topics: z.array(studyTopic).max(8),
  profile: z.string().optional(),
  cursor: z.int().nonnegative(),
  notes: z.array(studyNote).max(32),
  lastAt: z.int().optional(),
  lastTopic: studyTopic.optional(),
  outcome: z.enum(['learned', 'reviewed', 'corrected', 'uncertain', 'noWeb', 'noTopics', 'noModel', 'interrupted']).optional(),
})
export type StudyNote = z.infer<typeof studyNote>
export type StudyRecord = z.infer<typeof studyRecord>
