import { z } from 'zod'
import { fileId, indexRecords as rows, snapshotSchema, roleNameKey, modelPreset } from '../../shared/index.js'
import { roleLayout } from '../../shared/role-layout.js'
import { federatedRunSchema, federatedSeatSchema } from '../../shared/federation.js'
import { teamCharter, scopedBrief } from '../../shared/federation-briefs.js'
import { federationTaskBoard } from '../../shared/federation-tasks.js'
import { metadataSchema } from '../federation/meta.js'
import { knowledgeRows } from './knowledge.js'
import { check } from './codec.js'

const chat = rows.remote_roles.omit({ key: true }).extend({ privateKey: z.string().max(128).optional() })
const role = z.strictObject({
  id: fileId,
  card: z.string(),
  memories: z.array(z.strictObject({ id: fileId, text: z.string() })),
  versions: z.array(snapshotSchema).min(1),
  knowledge: knowledgeRows.optional(),
  avatar: rows.role_avatars.optional(),
  study: rows.role_study.optional(),
  activity: rows.role_activity.optional(),
  model: rows.role_models.optional(),
  exchange: rows.role_exchange.optional(),
  chat: chat.optional(),
})
const team = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('native'),
    run: rows.team_runs,
    seats: z.array(rows.team_seats),
    generations: z.array(rows.seat_generations),
    brief: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('federated'),
    run: federatedRunSchema,
    seats: z.array(federatedSeatSchema),
    metadata: metadataSchema,
    board: federationTaskBoard.optional(),
    charter: teamCharter.optional(),
    briefs: z.array(scopedBrief).optional(),
  }),
])
const session = z.strictObject({
  header: z
    .object({
      id: z.string().regex(/^rt-(root|training|child)-[a-zA-Z0-9_-]{1,128}$/),
      version: z.int(),
      createdAt: z.int(),
      cwd: z.string().optional(),
      isSeeded: z.boolean(),
    })
    .passthrough(),
  events: z.array(z.object({ seq: z.int().nonnegative(), type: z.string() }).passthrough()),
  inherited: z.int().nonnegative(),
  sandbox: z.boolean(),
})
export const document = z.strictObject({
  format: z.literal(1),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  created: z.iso.datetime(),
  roles: z.array(role),
  presets: z.array(modelPreset).max(50).default([]),
  layout: roleLayout,
  teams: z.array(team),
  discussions: z.array(rows.role_discussions),
  training: z.array(rows.training_sessions),
  sessions: z.array(session),
  missing: z.array(z.string()),
  offices: z.array(rows.team_offices),
  costumes: z.array(rows.team_costumes),
  parts: z.array(rows.team_office_parts),
})
export type Bundle = z.infer<typeof document>
export type Role = Bundle['roles'][number]
export type Team = Bundle['teams'][number]
export type SavedSession = Bundle['sessions'][number]
export const head = (role: Role) => role.versions[role.versions.length - 1]
export const info = (t: Team) => (t.kind === 'native' ? t.run : t.metadata.meta)
export function ids(bundle: Pick<Bundle, 'training' | 'teams'>) {
  const sessions = new Set(bundle.training.map((row) => row.sessionId))
  for (const t of bundle.teams) {
    for (const s of t.seats) sessions.add(s.currentSessionId)
    for (const gen of t.kind === 'native' ? t.generations : t.metadata.generations) sessions.add(gen.sessionId)
  }
  return sessions
}
function unique(keys: string[]) {
  check(new Set(keys).size === keys.length)
}
export function validate(b: Bundle) {
  unique(b.presets.map((p) => p.id))
  const roles = new Set(b.roles.map((r) => r.id)),
    runs = new Set(b.teams.map((t) => t.run.runId))
  check(roles.size === b.roles.length && runs.size === b.teams.length)
  unique(b.roles.map((r) => roleNameKey(head(r).role.meta.name)))
  for (const r of b.roles) {
    unique(r.memories.map((m) => m.id))
    for (const row of [r.study, r.chat, r.model, r.avatar, r.exchange, r.activity])
      if (row) check(row.roleId === r.id)
    r.versions.forEach((s, i) =>
      check(s.roleId === r.id && s.role.meta.id === r.id && s.publishedRevision === i + 1),
    )
  }
  unique(b.training.map((x) => x.trainingId))
  for (const row of b.training)
    check(
      roles.has(row.roleId) &&
        !row.initializing &&
        !row.replaces?.length &&
        row.sessionId.startsWith('rt-training-'),
    )
  unique(b.teams.flatMap((t) => t.seats.map((s) => s.seatId)))
  for (const t of b.teams) {
    const id = t.run.runId
    check(fileId.safeParse(id).success && id === info(t).runId)
    const seats = new Map(t.seats.map((s) => [s.seatId, s.parentSeatId]))
    check(seats.get(t.run.leaderSeatId) === null)
    for (const s of t.seats) {
      check(
        s.runId === id &&
          fileId.safeParse(s.seatId).success &&
          (s.roleId === null || fileId.safeParse(s.roleId).success),
      )
      let parent = s.parentSeatId
      const seen = new Set([s.seatId])
      while (parent) {
        check(!seen.has(parent) && seats.has(parent))
        seen.add(parent)
        parent = seats.get(parent) ?? null
      }
    }
    if (t.kind === 'native') {
      check(
        ['active', 'archived'].includes(t.run.status) &&
          t.seats.some((s) => s.seatId === t.run.leaderSeatId && s.currentSessionId === t.run.rootSessionId),
      )
      check(!t.seats.some((s) => s.joining || s.reset || s.removing), 'busy')
      check(t.generations.every((g) => seats.has(g.seatId)))
    } else {
      check(!t.metadata.deleted && t.metadata.meta.runId === id && /^[a-f0-9]{64}$/.test(id))
      check(!t.charter || t.charter.runId === id)
      check(!t.briefs || t.briefs.every((x) => x.runId === id))
    }
  }
  const all = ids(b)
  for (const id of all) check(/^rt-(root|child|training)-[a-zA-Z0-9_-]{1,128}$/.test(id))
  unique([...b.sessions.map((s) => s.header.id), ...b.missing])
  check(all.size === b.sessions.length + b.missing.length && b.missing.every((s) => all.has(s)))
  for (const s of b.sessions) {
    check(all.has(s.header.id) && s.inherited <= s.events.length && s.events.every((e, i) => e.seq === i))
    if (s.sandbox) check(b.training.some((r) => r.sessionId === s.header.id))
  }
  const costumes = new Set(b.offices.flatMap((o) => o.models.map((m) => m.revision)))
  const parts = new Set(
    b.offices.flatMap((o) =>
      (o.meshes ?? []).flatMap((m) => Array.from({ length: m.parts }, (_, i) => m.revision + '-' + i)),
    ),
  )
  for (const row of b.costumes) check(costumes.has(row.revision))
  for (const row of b.parts) check(parts.has(row.id))
  for (const o of b.offices) {
    check(runs.has(o.runId))
    for (const ref of o.models) check(b.costumes.some((m) => m.revision === ref.revision))
    for (const ref of o.meshes ?? [])
      for (let i = 0; i < ref.parts; i++) check(b.parts.some((p) => p.id === ref.revision + '-' + i))
  }
  check(b.discussions.every((d) => roles.has(d.from) && roles.has(d.to)))
  return b
}
