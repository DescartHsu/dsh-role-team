import { randomUUID } from 'node:crypto'
import { dirname, isAbsolute, join, relative, sep } from 'node:path'
import { lstat, readdir, realpath, unlink } from 'node:fs/promises'
import { z } from 'zod'
import type { CredentialKey } from '@deepseek-ai/dsh-credentials'
import {
  defaults,
  filename,
  schedule,
  codes,
  request,
  type Request,
  type Reply,
  type Schedule,
  type Code,
} from '../../shared/backup.js'
import { directory, readFileText, stageText } from '../role-store/files.js'
import { lockFederationPath } from '../federation/lock.js'
import { Problem, check, readArchive, seal, sha, unseal, writeArchive } from './codec.js'
import { document, validate, type Bundle } from './data.js'
import { capture, full, type Source } from './capture.js'
import { asCopies } from './copies.js'
import { apply, preview, remap } from './restore.js'

const config = schedule.extend({
  ref: z.uuid().optional(),
  last: z.string().optional(),
  slot: z.string().optional(),
  issue: codes.optional(),
  fingerprint: z.string().optional(),
  history: z.array(z.strictObject({ name: filename, hash: z.string() })),
})
type Config = z.infer<typeof config>
const credential = (id: string) => ('role-team/backup-' + id) as CredentialKey
const issue = (err: unknown): Code =>
  err instanceof Problem ? err.code : err instanceof z.ZodError ? 'invalid' : 'failure'
const inside = (base: string, path: string) => {
  const tail = relative(base, path)
  return tail !== '..' && !tail.startsWith('..' + sep) && !isAbsolute(tail)
}
export function slot(settings: Schedule, now: Date) {
  const [h, m] = settings.time.split(':').map(Number)
  const dt = new Date(now)
  dt.setHours(h, m, 0, 0)
  if (dt > now) dt.setDate(dt.getDate() - 1)
  if (settings.frequency === 'weekly') dt.setDate(dt.getDate() - ((dt.getDay() - settings.day + 7) % 7))
  return dt.toISOString()
}
export class BackupManager {
  private readonly home: string
  private readonly settings: string
  private timer?: ReturnType<typeof setInterval>
  private pending?: Promise<Reply>
  private closed = false
  private lastTry = 0
  constructor(private readonly source: Source) {
    this.home = join(dirname(source.runtime.roles.root), 'backups')
    this.settings = join(source.runtime.roles.root, '.backup-settings.json')
  }
  start() {
    this.timer = setInterval(() => void this.tick(), 60000)
    this.timer.unref()
    void this.tick()
  }
  async stop() {
    this.closed = true
    clearInterval(this.timer)
    await this.pending
  }
  private async read() {
    const file = await readFileText(this.settings)
    return config.parse(file ? JSON.parse(file.text) : { ...defaults, history: [] })
  }
  private async save(value: Config) {
    const temp = await stageText(this.settings, JSON.stringify(config.parse(value)))
    try {
      await temp.commit(false)
    } finally {
      await temp.discard()
    }
  }
  private async folder(input: string) {
    const root = this.source.runtime.roles.root
    const path = input.trim() || this.home
    check(isAbsolute(path), 'folder')
    try {
      const create = path === this.home
      check(await directory(path, create), 'folder')
      const dir = await realpath(path)
      for (const other of [
        root,
        root + '.knowledge',
        root + '.training-sandboxes',
        join(dirname(root), 'teams'),
        join(dirname(root), 'federation'),
      ])
        check(!inside(other, dir), 'folder')
      return dir
    } catch {
      throw new Problem('folder')
    }
  }
  private async write(dir: string, b: Bundle, password: string, what: string) {
    const file = 'RoleTeam-' + what + '-' + b.created.replace(/[-:.]/g, '') + '-' + randomUUID() + '.rtbackup'
    const bytes = await seal(JSON.stringify(b), password)
    await writeArchive(join(dir, file), bytes)
    return { name: file, hash: sha(bytes) }
  }
  private exclusive(fn: () => Promise<Reply>): Promise<Reply> {
    if (this.pending || this.closed) return Promise.resolve({ error: 'busy' })
    const task = (async () => {
      const release = await lockFederationPath(this.settings, false)
      try {
        return await fn()
      } finally {
        await release()
      }
    })()
      .catch((e): Reply => ({ error: issue(e) }))
      .finally(() => {
        this.pending = undefined
      })
    this.pending = task
    return task
  }
  async tick(now = new Date()) {
    if (this.closed || this.pending || now.getTime() - this.lastTry < 300000) return
    const current = await this.read().catch(() => null)
    if (!current || current.frequency === 'off' || current.slot === slot(current, now)) return
    await this.exclusive(async () => {
      const cfg = await this.read()
      const due = slot(cfg, now)
      if (cfg.frequency === 'off' || cfg.slot === due) return {}
      this.lastTry = now.getTime()
      try {
        const vault = this.source.runtime.native.ctx.get('credentials')
        check(cfg.ref && vault, 'vault')
        const rec = await vault.readRecord(credential(cfg.ref))
        const pass = rec?.kind === 'grant' && (rec.payload as { value?: string })?.value
        check(typeof pass === 'string' && pass.length >= 10, 'vault')
        const folder = await this.folder(cfg.folder)
        const bundle = await capture(this.source, full)
        const fingerprint = sha(JSON.stringify({ ...bundle, created: '' }))
        const previous = cfg.history.at(-1)
        if (
          !previous ||
          cfg.fingerprint !== fingerprint ||
          sha(await readArchive(join(folder, previous.name)).catch(() => Buffer.alloc(0))) !== previous.hash
        ) {
          const saved = await this.write(folder, bundle, pass, 'auto')
          cfg.history.push(saved)
          cfg.fingerprint = fingerprint
          cfg.last = now.toISOString()
        }
        cfg.slot = due
        delete cfg.issue
        const old = cfg.history.splice(0, Math.max(0, cfg.history.length - cfg.keep))
        await this.save(cfg)
        // Only remove byte-identical automatic files that this installation wrote.
        for (const file of old) {
          if (!file.name.startsWith('RoleTeam-auto-')) continue
          const path = join(folder, file.name)
          try {
            if (sha(await readArchive(path)) === file.hash) await unlink(path)
          } catch {
            /* unavailable or moved */
          }
        }
      } catch (e) {
        cfg.issue = issue(e)
        await this.save(cfg)
      }
      return {}
    })
  }
  async run(input: Request): Promise<Reply> {
    const parsed = request.safeParse(input)
    if (!parsed.success) return { error: 'invalid' }
    const cmd = parsed.data
    return this.exclusive(async () => {
      const { runtime, fed } = this.source
      const cfg = await this.read()
      if (cmd.action === 'pause') {
        const { ref, ...settings } = cfg
        await this.save({ ...settings, issue: undefined, frequency: 'off' })
        if (ref) await runtime.native.ctx.get('credentials')?.deleteRecord(credential(ref))
        return {}
      }
      if (cmd.action === 'schedule') {
        const settings = cmd.settings
        check(settings.frequency !== 'off')
        const vault = runtime.native.ctx.get('credentials')
        const folder = await this.folder(settings.folder)
        const next: Config = {
          ...settings,
          folder,
          slot: slot(settings, new Date()),
          history: cfg.folder === folder ? cfg.history : [],
          last: cfg.last,
        }
        check(vault, 'vault')
        const id = randomUUID()
        await vault.modifyRecord(credential(id), async () => ({
          kind: 'grant',
          payload: { value: cmd.password },
        }))
        next.ref = id
        try {
          await this.save(next)
        } catch (e) {
          if (next.ref) await vault?.deleteRecord(credential(next.ref))
          throw e
        }
        if (cfg.ref) await vault?.deleteRecord(credential(cfg.ref))
        this.lastTry = 0
        return {}
      }
      const folder = await this.folder(cmd.folder)
      if (cmd.action === 'list') {
        const files = []
        for (const entry of await readdir(folder, { withFileTypes: true })) {
          if (!entry.isFile() || !filename.safeParse(entry.name).success) continue
          const stat = await lstat(join(folder, entry.name)).catch(() => null)
          if (stat?.isFile()) files.push({ file: entry.name, bytes: stat.size, at: stat.mtimeMs })
        }
        const roles = (await runtime.roles.listRoles()).map((s) => ({
          id: s.roleId,
          name: runtime.roles.published(s.roleId)?.role.meta.name ?? s.roleId,
        }))
        const runs = [
          ...runtime.index.runs.list().filter((r) => r.status === 'active' || r.status === 'archived'),
          ...fed.listTeams().map((t) => t.meta),
        ]
        const { frequency, time, day, keep } = cfg
        return {
          catalog: {
            folder,
            files: files.sort((a, b) => b.at - a.at),
            roles,
            teams: runs.map((r) => ({ id: r.runId, name: r.title })),
            settings: { frequency, time, day, keep, folder: cfg.folder },
            issue: cfg.issue,
            last: cfg.last,
          },
        }
      }
      if (cmd.action === 'save') {
        const data = await capture(this.source, cmd)
        const written = await this.write(folder, data, cmd.password, cmd.scope)
        return { saved: join(folder, written.name) }
      }
      const bytes = await readArchive(join(folder, cmd.file))
      const hash = cmd.copies ? sha('copies-' + sha(bytes)) : sha(bytes)
      if (cmd.action === 'restore') check(cmd.hash === hash, 'changed')
      const raw = await unseal(bytes, cmd.password)
      check((raw as { format?: number })?.format === 1, 'version')
      const original = validate(document.parse(raw))
      const b = cmd.copies ? await asCopies(runtime.roles, original, hash) : original
      const plan = await preview(this.source, b, hash)
      if (cmd.action === 'inspect') return { preview: plan }
      check(!plan.conflicts.length, 'conflict')
      check(!cmd.identity || plan.identities > 0, 'identity')
      const paths = await remap(b, cmd, runtime.roles.root)
      check(b.roles.length || b.teams.length || b.presets.length, 'invalid')
      const before = await capture(this.source, full)
      const safety = await this.write(folder, before, cmd.password, 'before')
      await apply(this.source, b, paths, cmd.identity)
      return { saved: join(folder, safety.name), restored: true }
    })
  }
}
