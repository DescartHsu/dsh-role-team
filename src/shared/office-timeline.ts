import type { LiveNote, LiveState } from './office-live.js'

export type Handoff = { from: string; to: string; id?: string; report?: boolean; summary?: string }
type Member = { id: string; state: LiveState }

export class OfficeTimeline {
  private seq = 0
  private previous = new Map<string, LiveState>()
  private routes = new Set<string>()
  notes: LiveNote[] = []

  append(note: Omit<LiveNote, 'seq'>) {
    this.notes = [{ ...note, seq: ++this.seq }, ...this.notes].slice(0, 100)
  }

  update(members: Member[], links: Handoff[], at: number) {
    const next = new Map(members.map((m) => [m.id, m.state]))
    const recent = this.notes.filter(
      (n) => at - n.at < 300_000 && next.has(n.from) && (!n.to || next.has(n.to)),
    )
    if (recent.length !== this.notes.length) this.notes = recent
    for (const { id, state } of members) {
      const before = this.previous.get(id)
      if (before === state || state === 'archived' || (!before && state === 'seatIdle')) continue
      const ended = state === 'seatIdle' && (before === 'seatWorking' || before === 'seatBackgroundJob')
      this.append({ from: id, kind: ended ? 'ended' : state, at })
    }
    const routes = new Set<string>()
    for (const { from, to, report, summary, id } of links) {
      if (!next.has(from) || !next.has(to)) continue
      const key = JSON.stringify([from, to, report, id, summary])
      if (routes.has(key)) continue
      routes.add(key)
      if (!this.routes.has(key)) {
        const words = Array.from(summary?.replace(/\s+/gu, ' ').trim() ?? '')
        const text = words.length > 140 ? words.slice(0, 139).join('') + '…' : words.join('')
        this.append({ from, to, kind: report ? 'report' : 'handoff', at, ...(text && { text }) })
      }
    }
    this.previous = next
    this.routes = routes
    return this.notes
  }
}
