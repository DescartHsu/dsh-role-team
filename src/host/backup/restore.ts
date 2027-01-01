import { randomUUID } from 'node:crypto'
import { dirname, join } from 'node:path'
import { lstat, mkdir, mkdtemp, rmdir, unlink } from 'node:fs/promises'
import type { SessionId, SessionHeader, SessionEvent, SessionLogOffset } from '@deepseek-ai/dsh-session'
import type { Plan, Request } from '../../shared/backup.js'
import { z } from 'zod'
import { roleNameKey, modelPreset } from '../../shared/index.js'
import { emptyRoleLayout, roleLayout, type RoleLayout } from '../../shared/role-layout.js'
import { directory, stageText, missing, readFileText } from '../role-store/files.js'
import { serializeMarkdown } from '../role-store/markdown.js'
import { trainingWorkspacePath } from '../isolation/index.js'
import { withFederationFile } from '../federation/tasks.js'
import { generationKey } from '../storage/index.js'
import { identity, ready } from '../role-chat/protocol.js'
import { clearKnowledge } from '../knowledge/storage.js'
import { checkCard, key, type Source } from './capture.js'
import { check, Problem } from './codec.js'
import { head, info, type Bundle, type SavedSession } from './data.js'
import { knowledgePath, importKnowledge } from './knowledge.js'

type Restore = Extract<Request, { action: 'restore' }>
const exists = async (path: string) =>
  lstat(path).then(
    () => true,
    (e) => {
      if (missing(e)) return false
      throw e
    },
  )
function movements(s: SavedSession) {
  return s.events.flatMap((e) => {
    if (e.type !== 'working-directory/change' && e.type !== 'workspace-root/change') return []
    const data = e.data as { cwd: string }
    check(typeof data?.cwd === 'string')
    return [data]
  })
}
export function pathsOf(b: Bundle) {
  const paths = new Set<string>()
  for (const r of b.roles) {
    const path = head(r).role.meta.defaultWorkspaceCwd
    if (path) paths.add(path)
  }
  for (const t of b.teams) paths.add(info(t).workspaceCwd)
  for (const s of b.sessions) {
    if (!s.sandbox && s.header.cwd) paths.add(s.header.cwd)
    for (const { cwd } of movements(s)) if (!s.sandbox || cwd !== s.header.cwd) paths.add(cwd)
  }
  return paths
}
export async function preview({ runtime, domain }: Source, b: Bundle, hash: string): Promise<Plan> {
  const { index: idx, roles: store } = runtime,
    root = store.root
  const conflicts = new Set<string>()
  const names = new Set(
    (await store.listRoles()).map(({ roleId }) => roleNameKey(store.published(roleId)?.role.meta.name ?? '')),
  )
  for (const r of b.roles) {
    const { meta } = checkCard(r)
    if (
      names.has(roleNameKey(meta.name)) ||
      (await exists(join(root, r.id))) ||
      (await store.isRetired(r.id)) ||
      (await exists(knowledgePath(root, r.id))) ||
      idx.chats.get(r.id)
    )
      conflicts.add(meta.name)
    if (r.chat?.privateKey) {
      await ready
      check(identity(r.chat.privateKey).address === r.chat.address)
    }
  }
  for (const t of b.teams) {
    const id = t.run.runId
    if (
      idx.runs.get(id) ||
      domain.table('federated_runs').get(id) ||
      idx.offices.get(id) ||
      (await exists(join(dirname(root), 'federation', 'meta-' + id + '.json'))) ||
      (await exists(join(dirname(root), 'teams', id)))
    )
      conflicts.add(info(t).title)
  }
  for (const id of [...b.sessions.map((s) => s.header.id), ...b.missing])
    if (await runtime.native.ctx.sessionPersistence.stat(id as SessionId)) conflicts.add(id)
  const paths = []
  for (const from of pathsOf(b)) {
    const to = await trainingWorkspacePath(from, root).catch(() => '')
    paths.push({ from, to })
  }
  return {
    hash,
    created: b.created,
    version: b.version,
    roles: b.roles.map((r) => head(r).role.meta.name),
    teams: b.teams.map((t) => info(t).title),
    sessions: b.sessions.length,
    memories: b.roles.reduce((n, r) => n + r.memories.length, 0),
    knowledge: b.roles.reduce((n, r) => n + (r.knowledge?.passages.length ?? 0), 0),
    offices: b.offices.length,
    identities: b.roles.filter((r) => r.chat?.privateKey).length,
    remote: b.roles.filter((r) => r.chat).length,
    missing: b.missing.length,
    paths,
    conflicts: [...conflicts],
  }
}
export async function remap(b: Bundle, input: Restore, root: string) {
  const map = new Map<string, string>()
  const expected = pathsOf(b)
  for (const { from, to } of input.paths) {
    check(expected.has(from) && !map.has(from) && to, 'path')
    map.set(
      from,
      await trainingWorkspacePath(to, root).catch(() => {
        throw new Problem('path')
      }),
    )
  }
  check(map.size === expected.size, 'path')
  return map
}
function mergeLayout(layout: RoleLayout, next: RoleLayout) {
  const known = new Set([...layout.ungrouped, ...layout.groups.flatMap((g) => g.roles)])
  for (const group of next.groups) {
    const old = layout.groups.find((g) => g.id === group.id || roleNameKey(g.name) === roleNameKey(group.name))
    const roles = group.roles.filter((id) => !known.has(id))
    if (old) old.roles.push(...roles)
    else layout.groups.push({ ...group, roles })
  }
  layout.ungrouped.push(...next.ungrouped.filter((id) => !known.has(id)))
  layout.revision++
  roleLayout.parse(layout)
}
// All imported files are addressed by validated record identifiers, never by
// paths from an archive. Only recorded creations participate in rollback.
export async function apply(source: Source, b: Bundle, paths: Map<string, string>, transfer: boolean) {
  const { runtime, domain } = source,
    { roles: store, index: idx } = runtime,
    root = store.root,
    base = dirname(root)
  const ctx = runtime.native.ctx,
    persistence = ctx.sessionPersistence
  const undo: Array<() => unknown> = []
  async function add<T>(
    table: { get: (id: string) => T | undefined; put: (row: T) => unknown; delete: (id: string) => unknown },
    id: string,
    value: T,
  ) {
    check(!table.get(id), 'conflict')
    await table.put(value)
    undo.push(() => table.delete(id))
  }
  async function folder(path: string, exclusive = false) {
    if (await directory(path)) {
      check(!exclusive, 'conflict')
      return path
    }
    await mkdir(path, { mode: 0o700 })
    undo.push(() => rmdir(path))
    return path
  }
  async function write(path: string, text: string, readonly = false) {
    const file = await stageText(path, text, readonly)
    try {
      await file.commit(true)
      undo.push(() => unlink(path))
    } finally {
      await file.discard()
    }
  }
  async function json(path: string, value: unknown) {
    if (value !== undefined) await write(path, JSON.stringify(value))
  }
  const mapped = (path: string) => {
    const value = paths.get(path)
    check(value, 'path')
    return value
  }
  await store.withBackupLock(async () => {
    try {
      for (const r of b.roles) {
        const card = checkCard(r)
        const id = r.id,
          dir = await folder(join(root, id), true)
        const from = card.meta.defaultWorkspaceCwd,
          to = from ? mapped(from) : undefined
        if (r.memories.length) {
          const mem = await folder(join(dir, 'memories'))
          for (const m of r.memories) await write(join(mem, m.id + '.md'), m.text)
        }
        const versions = await folder(join(dir, 'snapshots'))
        for (const v of r.versions)
          await write(
            join(versions, 'rev-' + String(v.publishedRevision).padStart(4, '0') + '.json'),
            JSON.stringify(v, null, 2) + '\n',
            true,
          )
        if (r.knowledge) {
          await folder(root + '.knowledge')
          check(!(await exists(knowledgePath(root, id))), 'conflict')
          undo.push(() => clearKnowledge(root, id))
          importKnowledge(root, id, r.knowledge, from, to)
        }
        if (r.avatar) await add(idx.avatars, id, r.avatar)
        if (r.activity) await add(idx.activity, id, r.activity)
        if (r.model) await add(idx.models, id, r.model)
        if (r.exchange) await add(idx.exchange, id, { ...r.exchange, enabled: false, automatic: false })
        if (r.study) {
          const bg = r.study.background
          await add(idx.study, id, {
            ...r.study,
            enabled: false,
            background: bg && { ...bg, local: false, reading: undefined, jobs: bg.jobs.map((j) => ({ ...j, enabled: false })) },
          })
        }
        if (r.chat) {
          const vault = ctx.get('credentials')
          check(vault, 'vault')
          await ready
          const { privateKey, ...record } = r.chat
          const me = identity(transfer ? privateKey : undefined)
          const ref = randomUUID()
          await vault.modifyRecord(key(ref), async () => ({ kind: 'grant', payload: { value: me.secret } }))
          undo.push(() => vault.deleteRecord(key(ref)))
          const same = me.address === record.address
          await add(idx.chats, id, {
            ...record,
            key: ref,
            address: me.address,
            enabled: false,
            maxTurns: 0,
            spent: [],
            contacts: record.contacts.map((c) => ({ ...c, agent: false })),
            rooms: same ? record.rooms : [],
            messages: record.messages.map((m) => (m.from === record.address ? { ...m, from: me.address } : m)),
          })
        }
        await write(
          join(dir, 'role.md'),
          from === to ? r.card : serializeMarkdown({ ...card.meta, defaultWorkspaceCwd: to }, card.body),
        )
      }
      for (const s of b.sessions) {
        const old = s.header.cwd
        let cwd = old
        if (s.sandbox) {
          const role = b.training.find((r) => r.sessionId === s.header.id)!.roleId
          const location = await folder(join(await folder(root + '.training-sandboxes'), role))
          const made = await mkdtemp(join(location, 'session-'))
          undo.push(() => rmdir(made))
          cwd = made
        } else if (old) cwd = mapped(old)
        for (const change of movements(s)) change.cwd = change.cwd === old && cwd ? cwd : mapped(change.cwd)
        const header = { ...s.header, cwd } as unknown as SessionHeader
        check(!(await persistence.stat(header.id)), 'conflict')
        const writer = await persistence.create(
          header,
          s.header.isSeeded ? { inheritedEventCount: s.inherited as SessionLogOffset } : {},
        )
        undo.push(async () => {
          if (await persistence.stat(header.id)) {
            const reserved = await persistence.reserveDeletion(header.id)
            try {
              await reserved.delete()
            } finally {
              await reserved.release()
            }
          }
        })
        try {
          if (s.events.length) await writer.append(s.events as unknown as SessionEvent[])
          await writer.flush()
        } finally {
          await writer.close()
        }
      }
      for (const row of b.discussions) await add(idx.discussions, row.id, row)
      for (const row of b.training)
        if (!b.missing.includes(row.sessionId)) await add(idx.training, row.trainingId, row)
      for (const row of b.parts) await add(idx.officeParts, row.id, row)
      for (const row of b.costumes) await add(idx.costumes, row.revision, row)
      for (const row of b.offices) await add(idx.offices, row.runId, row)
      for (const t of b.teams) {
        const id = t.run.runId
        if (t.kind === 'native') {
          if (t.brief !== undefined) {
            const dir = await folder(join(await folder(join(base, 'teams')), id), true)
            await write(join(dir, 'brief.md'), t.brief)
          }
          for (const s of t.seats) await add(idx.seats, s.seatId, s)
          for (const g of t.generations) await add(idx.generations, generationKey(g.seatId, g.generation), g)
          await add(idx.runs, id, { ...t.run, workspaceCwd: mapped(t.run.workspaceCwd) })
        } else {
          const dir = await folder(join(base, 'federation'))
          check(!domain.table('federated_runs').get(id), 'conflict')
          t.metadata.meta.workspaceCwd = mapped(t.metadata.meta.workspaceCwd)
          t.metadata.undoable = []
          await json(join(dir, 'meta-' + id + '.json'), t.metadata)
          await json(join(dir, 'tasks-' + id + '.json'), t.board)
          if (t.charter || t.briefs) {
            const brief = await folder(join(await folder(join(dir, 'briefs')), id), true)
            await json(join(brief, 'charter.json'), t.charter)
            await json(join(brief, 'index.json'), t.briefs)
          }
          const seats = domain.table('federated_seats'),
            runs = domain.table('federated_runs')
          for (const s of t.seats) {
            check(!seats.get(s.seatId), 'conflict')
            await seats.put(s.seatId, s)
            undo.push(() => seats.delete(s.seatId))
          }
          await runs.put(id, t.run)
          undo.push(() => runs.delete(id))
        }
      }
      if (b.presets.length) {
        const path = join(base, 'model-presets.json')
        const old = await readFileText(path)
        const presets = old
          ? z.strictObject({ version: z.literal(1), presets: z.array(modelPreset) }).parse(JSON.parse(old.text))
              .presets
          : []
        const add = b.presets.filter(
          (p) => !presets.some((v) => v.id === p.id || roleNameKey(v.name) === roleNameKey(p.name)),
        )
        if (add.length) {
          check(presets.length + add.length <= 50, 'conflict')
          const combined = { version: 1, presets: [...presets, ...add] }
          const tmp = await stageText(path, JSON.stringify(combined))
          try {
            await tmp.commit(!old)
            undo.push(async () => {
              if (!old) return unlink(path)
              const before = await stageText(path, old.text)
              try {
                await before.commit(false)
              } finally {
                await before.discard()
              }
            })
          } finally {
            await tmp.discard()
          }
        }
      }
      await withFederationFile(
        root,
        '.role-layout.json',
        emptyRoleLayout,
        (v) => roleLayout.parse(v),
        async (layout, save) => {
          mergeLayout(layout, b.layout)
          await save()
        },
      )
    } catch (error) {
      let failed = false
      for (const revert of undo.reverse())
        try {
          await revert()
        } catch {
          failed = true
        }
      if (failed) throw new Problem('rollback')
      throw error
    }
  })
  await store.rescan()
}
