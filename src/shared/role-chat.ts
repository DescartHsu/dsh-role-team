import { z } from 'zod'

export const address = z.string().regex(/^rt1_[A-Za-z0-9_-]{43}$/)
const roomId = z.string().regex(/^room_[a-f0-9]{64}$/)
const target = z.union([address, roomId])
const label = z.string().trim().min(1).max(48).regex(/^[^\p{C}]+$/u)
export const contact = z.strictObject({ address, name: label, group: z.boolean(), agent: z.boolean() })
export const room = z.strictObject({ name: label, members: z.array(address).min(3).max(8) })
const turns = z.int().min(0).max(6)
export const policy = z.strictObject({
  enabled: z.boolean(), maxTurns: turns, daily: z.int().min(1).max(30),
})
export const broker = z.strictObject({
  enabled: z.boolean(), url: z.string().trim().max(300), username: z.string().trim().max(128),
})
export const brokerRecord = broker.extend({ secret: z.uuid().optional() })
export const messageText = z.string().trim().min(1).max(2000)
export const chatBody = z.strictObject({
  id: z.uuid(), thread: z.uuid(), step: turns, limit: turns, parent: z.uuid().optional(),
  room: roomId.optional(), text: messageText,
})
export const message = chatBody.extend({
  at: z.int().nonnegative(), from: address, conversation: target, received: z.array(address).max(7),
})
export const profile = policy.extend({
  address, contacts: z.array(contact).max(32), rooms: z.array(room.extend({ id: roomId })).max(24),
})
export const chatRecord = profile.extend({
  key: z.uuid(), messages: z.array(message).max(120), spent: z.array(z.number()).max(30),
  seen: z.array(z.strictObject({ id: z.uuid(), at: z.number() })).max(120),
})
export const chatStatus = z.strictObject({
  broker: broker.extend({ credentialSaved: z.boolean() }),
  state: z.enum(['off', 'connecting', 'online', 'error']),
  profile, online: z.array(address), remaining: z.int(), running: z.boolean(),
  issue: z.enum(['credentials', 'model', 'transport']).optional(),
  messages: z.array(message).optional(), cursor: z.string(),
})
export const chatEdit = z.discriminatedUnion('kind', [
  broker.extend({ kind: z.literal('broker'), brokerSecret: z.string().max(1024).optional() }),
  policy.extend({ kind: z.literal('policy') }),
  z.strictObject({ kind: z.literal('contact'), contact }),
  z.strictObject({ kind: z.literal('forget'), address }),
  z.strictObject({ kind: z.literal('join'), room }),
  z.strictObject({ kind: z.literal('leave'), room: roomId }),
])
export const chatSend = z.strictObject({ to: target, text: messageText, turns })
export type ChatEdit = z.infer<typeof chatEdit>
export type ChatSend = z.infer<typeof chatSend>
export type ChatStatus = z.infer<typeof chatStatus>
export type ChatMessage = z.infer<typeof message>
export type ChatBody = z.infer<typeof chatBody>
export type Broker = z.infer<typeof brokerRecord>
