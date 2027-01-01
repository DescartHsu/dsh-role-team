import { z } from 'zod'

export const bookHash = z.string().regex(/^[a-f0-9]{64}$/)
export const readingSettings = z.strictObject({
  enabled: z.boolean(),
  minutes: z.int().min(1).max(1440),
  online: z.boolean(),
})
export const defaultReading = { enabled: false, minutes: 15, online: false }
const short = z.string().trim().min(1).max(480)
const quote = z.string().trim().min(1).max(220)
const point = z.strictObject({ fact: short, quote })
export const readingResponse = z.strictObject({
  summary: z.string().trim().min(1).max(900),
  points: z.array(point).min(1).max(6),
  answer: z.string().trim().min(1).max(96),
  overview: z.string().trim().min(1).max(1000),
  comparison: z.strictObject({ index: z.int().nonnegative(), quote, reason: short }).nullable().optional(),
})
export const supplement = z.strictObject({
  anchor: quote,
  state: z.enum(['confirmed', 'changed', 'uncertain', 'unavailable']),
  topic: z.string().max(140),
  at: z.int(),
  fact: short.optional(),
  sources: z
    .array(
      z.strictObject({
        url: z.url({ protocol: /^https?$/ }).max(1600),
        quote,
        page: z.int().optional(),
      }),
    )
    .max(3),
})
export const readingNote = readingResponse.omit({ comparison: true }).extend({
  points: z
    .array(point.extend({ location: z.string() }))
    .min(1)
    .max(6),
  comparison: z.strictObject({ hash: bookHash, location: z.string(), quote, reason: short }).optional(),
  update: supplement.optional(),
})
export type ReadingNote = z.infer<typeof readingNote>
const count = z.int().nonnegative()
export const shelfPage = z.strictObject({
  total: count,
  finished: count,
  studied: count,
  mastered: count,
  due: count,
  units: count,
  books: z.array(
    z.strictObject({
      hash: bookHash,
      path: z.string(),
      units: count,
      studied: count,
      mastered: count,
      location: z.string(),
      overview: z.string(),
    }),
  ),
  selected: bookHash.optional(),
  notes: z.array(
    z.strictObject({
      seq: count,
      at: count,
      due: count,
      reviews: count,
      streak: count,
      note: readingNote,
      peer: z.string().optional(),
    }),
  ),
  conflicts: z.array(
    z.strictObject({ label: z.string(), value: z.string(), location: z.string(), path: z.string() }),
  ),
})
export type ShelfPage = z.infer<typeof shelfPage>
