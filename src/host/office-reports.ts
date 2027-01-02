import { randomUUID } from 'node:crypto'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { parseFederationSettlementHeader, teamMessage } from '../client/workbench/team-report-folding.js'
import type { OfficeReport } from '../shared/office-live.js'

type Seat = { seatId: string; currentSessionId: string; parentSeatId: string | null; status: string }
type Window = {
  seats: Map<string, Seat>
  until: number
  entries: Map<string, OfficeReport>
}

// A transient owner-only tap on final reports delivered to an actual parent seat.
// Never open a chat, read historical messages, collect assistant reasoning or inspect private DMs.
export class OfficeReports {
  private windows = new Map<string, Window>()
  private timer?: ReturnType<typeof setTimeout>

  private sweep = () => {
    clearTimeout(this.timer)
    this.timer = undefined
    const now = Date.now()
    for (const [id, w] of this.windows) if (w.until <= now) this.windows.delete(id)
    if (this.windows.size) this.timer = setTimeout(this.sweep, 10000).unref()
  }

  dispose() {
    clearTimeout(this.timer)
    this.windows.clear()
  }

  read(id: string, seats: readonly Seat[]) {
    const now = Date.now()
    const members = new Map(
      seats
        .filter((s) => s.status === 'active')
        .map((s) => [
          s.currentSessionId,
          {
            seatId: s.seatId,
            currentSessionId: s.currentSessionId,
            parentSeatId: s.parentSeatId,
            status: s.status,
          },
        ]),
    )
    const prior = this.windows.get(id)
    const window: Window =
      prior &&
      now < prior.until &&
      members.size === prior.seats.size &&
      [...members].every(
        ([sid, s]) =>
          prior.seats.get(sid)?.seatId === s.seatId && prior.seats.get(sid)?.parentSeatId === s.parentSeatId,
      )
        ? prior
        : { seats: members, until: 0, entries: new Map() }
    window.until = now + 12000
    this.windows.set(id, window)
    if (!this.timer) this.sweep()
    for (const [key, note] of window.entries) if (note.at < now - 12000) window.entries.delete(key)
    return Array.from(window.entries.values())
  }

  receive(target: string, event: SessionEvent) {
    if (!this.windows.size) return
    if (event.type !== 'user/message' && event.type !== 'agent/inbox/spliced') return
    const messages = event.type === 'user/message' ? [event.data] : event.data.inserted
    const at = Date.now()
    for (const w of this.windows.values()) {
      const to = w.seats.get(target)
      if (!to || w.until <= at) continue
      for (const msg of messages) {
        if (w.entries.has(msg.id)) continue
        const src = msg.source
        const native = src.kind === 'subagent-settled'
        if (
          !native &&
          !(src.kind === 'agent-message' && 'deliveryKind' in src && src.deliveryKind === 'settlement')
        )
          continue
        const fallback = 'from' in src ? src.from : null
        const sender =
          src.senderSessionId ??
          (fallback && typeof fallback === 'object' && 'sessionId' in fallback ? fallback.sessionId : null)
        const from = typeof sender === 'string' ? w.seats.get(sender) : undefined
        if (!from || from.parentSeatId !== to.seatId) continue
        let text = ''
        if (native) {
          const report = teamMessage(msg)
          if (!report || report.omitted || (report.status && report.status !== 'completed')) continue
          text = report.parts.flatMap((p) => ('text' in p ? [p.text] : [])).join('')
        } else {
          if ('senderSeatId' in src && src.senderSeatId !== from.seatId) continue
          const raw = msg.content.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('')
          const head = parseFederationSettlementHeader(raw, from.seatId)
          if (
            !head ||
            head.reason !== 'completed' ||
            head.partial ||
            ('turn' in src && src.turn !== head.turn)
          )
            continue
          text = raw.slice(head.bodyOffset)
        }
        const letters = Array.from(text.trim().replace(/\s+/gu, ' ').slice(0, 600))
        if (!letters.length) continue
        w.entries.set(msg.id, {
          key: randomUUID(),
          from: from.seatId,
          to: to.seatId,
          at,
          text: letters.length > 140 ? letters.slice(0, 139).join('') + '…' : letters.join(''),
        })
        if (w.entries.size > 32) w.entries.delete(w.entries.keys().next().value!)
      }
    }
  }
}
