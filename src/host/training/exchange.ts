import { randomUUID } from 'node:crypto'
import type { Input } from '../../shared/index.js'
import type { Discussion, ExchangeResult } from '../../shared/exchange.js'
import type { StudyNote } from '../../shared/study.js'
import { recallQuery } from './recall.js'
import { archive, journal, knowledge, putNote } from '../knowledge/storage.js'
import type { TeamRuntime } from '../team-runtime/index.js'
import { discuss, type Expert } from './exchange-dialogue.js'

const hour = 3_600_000
const contains = (d: Discussion, id: string) => d.from === id || d.to === id
const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9-]{3,}/g) ?? [])
function overlap(a: string, b: string) {
  const left = words(a)
  const right = b.toLowerCase()
  for (const match of a.matchAll(/(?=([\p{Script=Han}]{2}))/gu)) left.add(match[1])
  return [...left].filter(t => right.includes(t)).length
}

type Task = { controller: AbortController; automatic: boolean; ids: string[]; done?: Promise<ExchangeResult> }

export class RoleExchange {
  private task?: Task
  private stopped = false
  constructor(private readonly runtime: TeamRuntime) {}

  private get store() { return this.runtime.index }
  private config(roleId: string) {
    return this.store.exchange.get(roleId) ?? { roleId, enabled: false, automatic: false, dailyLimit: 3 }
  }
  private history(id: string) {
    return this.store.discussions.list().filter(d => contains(d, id)).sort((a, b) => b.at - a.at)
  }
  private remaining(id: string) {
    const spent = this.history(id).filter(d => Date.now() - d.at < 24 * hour).length
    return Math.max(0, this.config(id).dailyLimit - spent)
  }
  private active(id: string, automatic: boolean) {
    const row = this.config(id)
    return row.enabled && (!automatic || row.automatic) && !!this.runtime.roles.published(id)
  }
  private ready(id: string) {
    return !this.runtime.study.isRunning(id) && this.runtime.study.idle(id) && this.active(id, true) && this.remaining(id) > 0 &&
      Date.now() - (this.history(id)[0]?.at ?? 0) >= 6 * hour
  }
  private peers(id: string) {
    return this.store.exchange.list().filter(p => p.roleId !== id && this.active(p.roleId, false))
      .map(p => ({ id: p.roleId, name: this.runtime.roles.published(p.roleId)!.role.meta.name, automatic: p.automatic }))
  }
  recall(id: string, question: string) {
    const query = recallQuery(question)
    if (!this.active(id, false)) return []
    const explicit = /交流记录|上次.{0,20}(请教|交流|讨论)|最近.{0,20}(交流|讨论)|discussion history|last discussion/i.test(question)
    return this.history(id).slice(0, 12).filter(d => d.status === 'completed')
      .map(d => ({ d, score: query.codes.length ? query.score(d.shared?.fact ?? '', d.question)
        : overlap(question, [d.sender, d.recipient, d.question, d.shared?.fact].join(' ')) }))
      .filter(({ d, score }) => (!query.codes.length || score > 0)
        && (explicit || (d.check === 'supported' && score >= 2)))
      .sort((a, b) => b.score - a.score).slice(0, 2).map(({ d }) => d)
  }
  status(id: string) {
    const { roleId, ...settings } = this.config(id)
    return { ...settings, peers: this.peers(id), running: !!this.task?.ids.includes(id),
      available: this.remaining(id), history: this.history(id).slice(0, 12) }
  }
  configure(input: Input<'configureExchange'>) {
    return this.runtime.ordered('exchange', async () => {
      if (!this.runtime.roles.published(input.roleId)) throw new Error('Role not found')
      this.cancel(input.roleId)
      await this.store.exchange.put({ ...input, automatic: input.enabled && input.automatic })
      return true
    })
  }
  remove(id: string) {
    return this.runtime.ordered('exchange', async () => {
      this.cancel(id)
      if (this.store.exchange.get(id)) await this.store.exchange.delete(id)
      for (const d of this.history(id)) await this.store.discussions.delete(d.id)
    })
  }
  cancel(id: string) {
    if (this.task?.ids.includes(id)) this.task.controller.abort()
  }
  includes(id: string) { return !!this.task?.ids.includes(id) }
  interruptIdle(id?: string) {
    if (this.task?.automatic && (!id || this.includes(id))) this.task.controller.abort()
  }
  async stop() {
    this.stopped = true
    this.task?.controller.abort()
    await this.task?.done?.catch(() => {})
  }
  get running() { return !!this.task }

  async idle() {
    if (this.stopped || this.running || this.runtime.study.full) return
    const eligible = this.store.exchange.list().filter(p => p.enabled && p.automatic && this.ready(p.roleId))
    if (eligible.length < 2) return
    const lastSent = (id: string) => this.history(id).find(d => d.from === id)?.at ?? 0
    eligible.sort((a, b) => lastSent(a.roleId) - lastSent(b.roleId))
    await this.start({ roleId: eligible[0].roleId }, true)
  }

  async start(input: Input<'exchangeNow'>, automatic = false, external?: AbortSignal): Promise<ExchangeResult> {
    if (this.task || this.stopped || this.runtime.study.full || this.runtime.study.isRunning(input.roleId)) return 'busy'
    const task: Task = { controller: new AbortController(), ids: [input.roleId], automatic }
    this.task = task
    const signal = AbortSignal.any([task.controller.signal, AbortSignal.timeout(120_000), ...(external ? [external] : [])])
    task.done = this.run(input, task, signal)
    try { return await task.done } finally { this.task = undefined }
  }

  private notes(id: string) {
    const study = this.store.study.get(id)
    return study?.enabled ? study.notes.filter(n => !n.disputed && study.topics.includes(n.topic)) : []
  }
  private description(id: string) {
    const meta = this.runtime.roles.published(id)!.role.meta
    return [meta.name, meta.summary].filter(Boolean).join(' ')
  }
  private async expert(id: string): Promise<Expert> {
    const { name, summary, defaultModel } = this.runtime.roles.published(id)!.role.meta
    const model = defaultModel ?? this.store.models.get(id)?.selection ?? (await this.runtime.native.ctx.modelController.catalog()).default
    if (!model) throw new Error('Missing model')
    return { name, summary, model, notes: this.notes(id) }
  }

  private async run(input: Input<'exchangeNow'>, task: Task, signal: AbortSignal): Promise<ExchangeResult> {
    const { roleId: from, question } = input
    const { automatic } = task
    // The durable reservation counts even when a provider fails or DSH restarts mid-discussion.
    const reservation = await this.runtime.ordered('exchange', async () => {
      if (signal.aborted) return 'interrupted' as const
      if (!this.active(from, automatic)) return 'disabled' as const
      if (!this.remaining(from)) return 'limit' as const
      if (automatic && !this.ready(from)) return 'busy' as const
      const candidates = this.peers(from).filter(p => !this.runtime.study.isRunning(p.id) && (!input.peerId || p.id === input.peerId) &&
        (!automatic || this.ready(p.id)))
      if (!candidates.length) return 'unavailable' as const
      const available = candidates.filter(p => this.remaining(p.id))
      if (!available.length) return 'limit' as const
      const history = this.history(from)
      const notes = question ? [] : this.notes(from)
      const fresh = notes.filter(n => !history.some(d => d.shared?.fact === n.fact))
      const topic = question ?? fresh[0]?.topic ?? this.description(from)
      const rank = (id: string) => overlap(topic, this.description(id) + ' ' + this.notes(id).map(n => n.topic).join(' '))
      const last = (id: string) => history.find(d => contains(d, id))?.at ?? 0
      const peer = available.sort((a, b) => rank(b.id) - rank(a.id) || last(a.id) - last(b.id))[0]
      const to = peer.id
      task.ids.push(to)
      const entry: Discussion = { id: randomUUID(), at: Date.now(), automatic, from, to,
        sender: this.runtime.roles.published(from)!.role.meta.name, recipient: peer.name, status: 'interrupted' }
      const revisions = task.ids.map(id => this.runtime.roles.published(id)!.publishedRevision)
      await this.store.discussions.put(entry)
      // Keep each participant's twelve most recent discussions plus all live quota reservations.
      const counts = new Map<string, number>()
      const count = (id: string) => {
        const n = (counts.get(id) ?? 0) + 1
        counts.set(id, n)
        return n
      }
      for (const d of this.store.discussions.list().sort((a, b) => b.at - a.at)) {
        const senderCount = count(d.from), recipientCount = count(d.to)
        if (senderCount > 12 && recipientCount > 12 && entry.at - d.at >= 24 * hour)
          await this.store.discussions.delete(d.id)
      }
      return { entry, revisions, note: fresh[0] }
    })
    if (typeof reservation === 'string') return reservation
    const { entry, revisions, note } = reservation
    let result: Discussion
    try {
      signal.throwIfAborted()
      const [sender, recipient] = await Promise.all(task.ids.map(id => this.expert(id)))
      result = await discuss(this.runtime.native.ctx, sender, recipient, { ...entry, question }, note, signal)
    } catch {
      if (signal.aborted) return 'interrupted'
      result = { ...entry, status: 'failed' }
    }
    const committed = await this.runtime.ordered('exchange', async () => {
      if (signal.aborted || task.ids.some((id, i) => !this.active(id, automatic) ||
        this.runtime.roles.published(id)?.publishedRevision !== revisions[i])) return false
      await this.store.discussions.put(result)
      return true
    })
    if (!committed) return 'interrupted'
    if (note && result.check === 'conflict') await this.flagConflict(from, note, signal)
    return result.status
  }

  private flagConflict(id: string, note: StudyNote, signal: AbortSignal) {
    return this.runtime.ordered('training/' + id, async () => {
      const row = this.store.study.get(id)
      if (signal.aborted || !row?.enabled) return
      const match = row.notes.find(n => n.topic === note.topic && n.at === note.at && n.fact === note.fact)
      if (!match) return
      match.disputed = true
      knowledge(this.runtime.roles.root, id, db => {
        archive(db, row)
        putNote(db, match)
        journal(db, 'web', 'disputed', JSON.stringify(match))
      })
      await this.store.study.put(row)
    })
  }
}
