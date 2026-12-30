import { z } from 'zod'
import { background, clock, taskState } from './background.js'

export const studyTopic = z.string().trim().min(2).max(120).regex(/^[^\r\n\0]+$/)
export const studySettings = z.strictObject({ enabled: z.boolean() })
export const habitKinds = z.enum([
  'selection', 'comparison', 'specs', 'maintenance', 'troubleshooting', 'installation', 'joining',
  'compliance', 'food', 'material', 'safety', 'cost', 'supply', 'updates', 'examples', 'calculation',
  'testing', 'automation', 'configuration', 'evidence', 'design', 'cleaning', 'translation', 'performance',
])
export type HabitKind = z.infer<typeof habitKinds>
const studySignal = z.strictObject({
  at: z.int(),
  kinds: z.array(habitKinds).max(4),
  matches: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(2),
})
export type StudySignal = z.infer<typeof studySignal>
export const studyFocus = z.strictObject({ zh: z.string(), en: z.string() })
const finding = z.strictObject({
  fact: z.string().min(1).max(480),
  conditions: z.string().max(240).optional(),
  sources: z.array(z.strictObject({
    url: z.url({ protocol: /^https?$/ }).max(1600),
    quote: z.string().min(8).max(180),
    evidence: z.enum(['snippet', 'page', 'pdf']).optional(),
    page: z.int().positive().optional(),
  })).min(1).max(3),
  at: z.int(),
})
export const studyNote = finding.extend({
  topic: studyTopic,
  previous: finding.optional(),
  disputed: z.boolean().optional(),
})
export const studyEvent = z.strictObject({
  id: z.string(), at: z.int(), topic: studyTopic,
  outcome: z.enum(['snapshot', 'learned', 'reviewed', 'corrected', 'uncertain', 'disputed', 'indexed', 'conflict', 'report', 'revision']),
  fact: finding.shape.fact.optional(),
  previous: finding.shape.fact.optional(),
  sources: finding.shape.sources.optional(),
})
export type StudyEvent = z.infer<typeof studyEvent>
export const studyRecord = studySettings.extend({
  ...clock.shape,
  background: background.optional(),
  tasks: z.array(taskState).max(13).optional(),
  history: z.array(studyEvent).max(32).optional(),
  topics: z.array(studyTopic).max(8),
  profile: z.string().optional(),
  signals: z.array(studySignal).max(24).optional(),
  focusKey: z.string().optional(),
  cursor: z.int().nonnegative(),
  notes: z.array(studyNote).max(32),
  lastAt: z.int().optional(),
  lastTopic: studyTopic.optional(),
  outcome: z.enum(['learned', 'reviewed', 'corrected', 'uncertain', 'noWeb', 'noTopics', 'noModel', 'interrupted']).optional(),
})
export type StudyNote = z.infer<typeof studyNote>
export type StudyRecord = z.infer<typeof studyRecord>
