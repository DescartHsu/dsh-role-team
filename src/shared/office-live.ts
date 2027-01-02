import { z } from 'zod'
import type { OfficeLook } from './index.js'

export const officePath = '/role-team-office'
const device = z.string().uuid()
const command = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('status') }),
  z.strictObject({
    type: z.literal('start'),
    origin: z.string().max(300),
    names: z.boolean(),
    excerpts: z.boolean(),
  }),
  z.strictObject({ type: z.literal('invite') }),
  z.strictObject({ type: z.literal('approve'), device }),
  z.strictObject({ type: z.literal('remove'), device }),
  z.strictObject({ type: z.literal('stop') }),
  // Only text explicitly reviewed and shared by the owner is eligible for remote display.
  z.strictObject({
    type: z.literal('share'),
    seatId: z.string().min(1).max(256),
    text: z.string().trim().min(1).max(300),
  }),
])
export const officeRequest = z.strictObject({ runId: z.string().min(1).max(256), command })
export const officeResponse = z.strictObject({
  origin: z.string(),
  error: z.enum(['access', 'unavailable', 'invalid', 'expired', 'full']).optional(),
  room: z
    .strictObject({
      expires: z.number(),
      names: z.boolean(),
      excerpts: z.boolean(),
      url: z.string().optional(),
      inviteExpires: z.number().optional(),
      devices: z.array(
        z.strictObject({ id: device, code: z.string(), approved: z.boolean(), seen: z.number() }),
      ),
    })
    .optional(),
})
export const officeReport = z.strictObject({
  key: z.string(),
  from: z.string(),
  to: z.string(),
  text: z.string().max(300),
  at: z.number(),
})
export type OfficeReport = z.infer<typeof officeReport>
export type LiveCommand = z.infer<typeof command>
export type OfficeControl = z.infer<typeof officeResponse>
export type LiveState =
  | 'seatIdle'
  | 'seatWorking'
  | 'seatApproval'
  | 'seatBackgroundJob'
  | 'seatDelegated'
  | 'seatUnread'
  | 'resetting'
  | 'archived'
export type LiveNote = {
  seq: number
  at: number
  from: string
  to?: string
  kind: LiveState | 'handoff' | 'report' | 'excerpt' | 'ended' | 'delivered'
  text?: string
}
export type OfficeSnapshot = {
  epoch: string
  now: number
  look: OfficeLook
  members: { id: string; name: string; state: LiveState; lead: boolean }[]
  links: { from: string; to: string }[]
  notes: LiveNote[]
}
