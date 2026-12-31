import { dirname, join, relative, sep } from 'node:path'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { CredentialKey } from '@deepseek-ai/dsh-credentials'
import type { Domain } from '@deepseek-ai/dsh-storage-domain'
import pkg from '@descart/dsh-role-team/package.json' with { type: 'json' }
import { fileId, memoryMeta, roleMeta } from '../../shared/index.js'
import { roleLayout, emptyRoleLayout } from '../../shared/role-layout.js'
import type { Request } from '../../shared/backup.js'
import type { TeamRuntime } from '../team-runtime/index.js'
import type { FederationRuntime } from '../federation/runtime.js'
import type { federationDomain } from '../federation/store.js'
import { directory, readFileText } from '../role-store/files.js'
import { parseMarkdown, digest } from '../role-store/markdown.js'
import { exportKnowledge } from './knowledge.js'
import { document, validate, ids, type Bundle, type Team, type Role } from './data.js'
import { check } from './codec.js'

export type Source = { runtime: TeamRuntime; fed: FederationRuntime; domain: Domain<typeof federationDomain> }
export type Scope = Pick<Extract<Request, { action: 'save' }>, 'scope' | 'id' | 'identity'>
export const full: Scope = { scope: 'all', id: '', identity: false }
export const key = (id: string) => ('role-team/chat-' + id) as CredentialKey
export async function read(root: string, ...parts: string[]) {
  const name = parts.pop()!
  for (const part of parts) {
    root = join(root, part)
    if (!(await directory(root))) return
  }
  return (await readFileText(join(root, name)))?.text
}
export const layoutAt = async (root: string) =>
  roleLayout.parse(JSON.parse((await read(root, '.role-layout.json')) ?? JSON.stringify(emptyRoleLayout())))
export function checkCard(role: Role) {
  const card = parseMarkdown(role.card, roleMeta, role.id, 'role.md')
  const hashes = [['role.md', digest(role.card)]]
  for (const m of role.memories) {
    parseMarkdown(m.text, memoryMeta, m.id, 'memory.md')
    hashes.push([m.id, digest(m.text)])
  }
  const last = role.versions.at(-1)!
  check(
    last.sourceHash === digest(JSON.stringify(hashes)) && JSON.stringify(last.role) === JSON.stringify(card),
    'damaged',
  )
  return card
}
async function readTeamRows({ runtime, fed, domain }: Source, scope: Scope) {
  const result: Team[] = []
  if (scope.scope === 'role') return result
  const include = (id: string) => scope.scope === 'all' || id === scope.id
  const root = dirname(runtime.roles.root),
    idx = runtime.index
  for (const run of idx.runs.list()) {
    if (!include(run.runId) || run.status === 'failed') continue
    check(fileId.safeParse(run.runId).success)
    check(run.status === 'active' || run.status === 'archived', 'busy')
    const seats = idx.seats.list().filter((s) => s.runId === run.runId)
    const generations = idx.generations.list().filter((g) => seats.some((s) => s.seatId === g.seatId))
    result.push({
      kind: 'native',
      run,
      seats,
      generations,
      brief: await read(root, 'teams', run.runId, 'brief.md'),
    })
  }
  for (const { run, seats } of fed.listTeams()) {
    const id = run.runId
    if (!include(id)) continue
    check(/^[a-f0-9]{64}$/.test(id))
    check(!domain.table('reorg_intents').get(id), 'busy')
    const json = async (...parts: string[]) => {
      const content = await read(root, 'federation', ...parts)
      return content ? JSON.parse(content) : undefined
    }
    const metadata = await json('meta-' + id + '.json')
    check(metadata, 'damaged')
    result.push({
      kind: 'federated',
      run,
      seats,
      metadata,
      board: await json('tasks-' + id + '.json'),
      charter: await json('briefs', id, 'charter.json'),
      briefs: await json('briefs', id, 'index.json'),
    })
  }
  if (scope.scope === 'team') check(result.length === 1, 'changed')
  return result
}
export async function capture(source: Source, scope: Scope) {
  const { runtime } = source,
    { roles: store, index: idx, native } = runtime,
    root = store.root
  const teams = await readTeamRows(source, scope)
  const runIds = new Set(teams.map((t) => t.run.runId))
  const wanted = new Set(teams.flatMap((t) => t.seats.map((s) => s.roleId)))
  const states = (await store.rescan()).filter(
    (s) => scope.scope === 'all' || (scope.scope === 'team' ? wanted.has(s.roleId) : scope.id === s.roleId),
  )
  if (scope.scope === 'role') check(states.length === 1, 'changed')
  const roles: Role[] = []
  for (const { roleId: id, publishedRevision: rev, error } of states) {
    check(!error && rev, 'damaged')
    const versions = []
    for (let i = 1; i <= rev; i++) versions.push(await store.readSnapshot(id, i))
    const card = await read(root, id, 'role.md')
    check(card, 'damaged')
    const memories = []
    for (const mid of await store.listMemories(id)) {
      const text = await read(root, id, 'memories', mid + '.md')
      check(text, 'damaged')
      memories.push({ id: mid, text })
    }
    const remote = idx.chats.get(id)
    let chat: Role['chat']
    if (remote) {
      const { key: ref, ...values } = remote
      chat = values
      if (scope.identity) {
        const vault = native.ctx.get('credentials')
        check(vault, 'vault')
        const rec = await vault.readRecord(key(ref))
        const secret = rec?.kind === 'grant' && (rec.payload as { value?: string })?.value
        check(typeof secret === 'string' && secret.length > 0, 'vault')
        chat.privateKey = secret
      }
    }
    const role = {
      id,
      card,
      memories,
      versions,
      knowledge: exportKnowledge(root, id),
      avatar: idx.avatars.get(id),
      study: idx.study.get(id),
      activity: idx.activity.get(id),
      model: idx.models.get(id),
      exchange: idx.exchange.get(id),
      chat,
    }
    checkCard(role)
    roles.push(role)
  }
  const includes = (id: string) => roles.some((r) => r.id === id)
  const layout = await layoutAt(root)
  layout.groups = layout.groups
    .map((g) => ({ ...g, roles: g.roles.filter(includes) }))
    .filter((g) => scope.scope === 'all' || g.roles.length)
  layout.ungrouped = layout.ungrouped.filter(includes)
  const offices = idx.offices.list().filter((x) => runIds.has(x.runId))
  const costumes = idx.costumes
    .list()
    .filter((x) => offices.some((o) => o.models.some((m) => m.revision === x.revision)))
  const parts = idx.officeParts
    .list()
    .filter((x) => offices.some((o) => o.meshes?.some((m) => x.id.startsWith(m.revision + '-'))))
  const training = idx.training.list().filter((t) => includes(t.roleId))
  check(!training.some((t) => t.initializing || t.replaces?.length), 'busy')
  const discussions = idx.discussions.list().filter((d) => includes(d.from) && includes(d.to))
  const presetFile = scope.scope === 'all' ? await read(dirname(root), 'model-presets.json') : undefined
  const presets = presetFile ? JSON.parse(presetFile).presets : []
  const sessionIds = ids({ teams, training })
  const idle = () => !native.ctx.agents.list().some((a) => sessionIds.has(a.id) && a.status === 'running')
  check(idle(), 'busy')
  const persistence = native.ctx.sessionPersistence
  const sessions: Bundle['sessions'] = [],
    missing: string[] = []
  if (sessionIds.size) await persistence.flush()
  for (const value of sessionIds) {
    const id = value as SessionId
    if (!(await persistence.stat(id))) {
      missing.push(id)
      continue
    }
    const reader = await persistence.open(id, 'read')
    try {
      const { header, inheritedEventCount } = reader
      const { events } = await reader.read()
      const rel = header.cwd && relative(root + '.training-sandboxes', header.cwd)
      const sandbox = !!rel && rel.split(sep)[0] === training.find((t) => t.sessionId === id)?.roleId
      sessions.push({
        header: { ...header },
        events: events.map((e) => ({ ...e })),
        inherited: inheritedEventCount,
        sandbox,
      })
    } finally {
      await reader.close()
    }
  }
  check(idle(), 'busy')
  return validate(
    document.parse({
      format: 1,
      version: pkg.version,
      created: new Date().toISOString(),
      roles,
      presets,
      layout,
      teams,
      offices,
      costumes,
      parts,
      discussions,
      training,
      sessions,
      missing,
    }),
  )
}
