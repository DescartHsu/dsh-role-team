import { z } from 'zod'
import { discussion } from './exchange.js'
import { studyEvent } from './study.js'

export const activityItem = z.discriminatedUnion('kind', [
  studyEvent.extend({ kind: z.literal('study'), unread: z.boolean() }),
  discussion.extend({ kind: z.literal('exchange'), unread: z.boolean() }),
])
export const activitySummary = z.strictObject({
  roleId: z.string(), visible: z.boolean(), unread: z.int(), revision: z.string(),
})
export type ActivityItem = z.infer<typeof activityItem>
export type ActivitySummary = z.infer<typeof activitySummary>
export function needsReview(item: ActivityItem) {
  return item.kind === 'exchange' ? item.check === 'conflict'
    : ['corrected', 'disputed', 'conflict', 'revision'].includes(item.outcome)
}
