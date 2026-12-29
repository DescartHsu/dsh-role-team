import { z } from 'zod'

export const exchangeSettings = z.strictObject({
  enabled: z.boolean(),
  automatic: z.boolean(),
  dailyLimit: z.int().min(1).max(6),
})
export const exchangeQuestion = z.string().trim().min(2).max(400).regex(/^[^\r\n\0]+$/)
export const exchangeSource = z.strictObject({
  url: z.url({ protocol: /^https?$/ }).max(1600),
  quote: z.string().trim().min(8).max(180),
})
export const discussion = z.strictObject({
  id: z.string(),
  at: z.int(),
  automatic: z.boolean(),
  from: z.string(), to: z.string(),
  sender: z.string(), recipient: z.string(),
  status: z.enum(['interrupted', 'failed', 'completed']),
  question: exchangeQuestion.optional(),
  shared: z.strictObject({ fact: z.string().max(480), source: exchangeSource }).optional(),
  answer: z.string().max(900).optional(),
  conclusion: z.string().max(600).optional(),
  check: z.enum(['supported', 'conflict', 'uncertain']).optional(),
  evidence: exchangeSource.optional(),
})
export const exchangeStatus = exchangeSettings.extend({
  available: z.int().nonnegative(),
  running: z.boolean(),
  peers: z.array(z.strictObject({ id: z.string(), name: z.string(), automatic: z.boolean() })),
  history: z.array(discussion),
})
export const exchangeResult = z.enum(['completed', 'disabled', 'busy', 'limit', 'unavailable', 'interrupted', 'failed'])
export type ExchangeResult = z.infer<typeof exchangeResult>
export type Discussion = z.infer<typeof discussion>
