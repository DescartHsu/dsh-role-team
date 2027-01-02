import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { OfficeSource } from './office-source.js'
import {
  officePath,
  type OfficeControl,
  type OfficeSnapshot,
  type LiveCommand,
} from '../shared/office-live.js'
import { OfficeTimeline } from '../shared/office-timeline.js'

export interface OfficeWeb {
  getOrigin(): string
  register(route: {
    path: string
    kind: 'prefix'
    auth: 'anonymous'
    handler(req: IncomingMessage, res: ServerResponse): Promise<void>
  }): () => void
}

type Device = { id: string; code: string; approved: boolean; seen: number; deadline: number; after: number }
type Room = {
  origin: string
  expires: number
  names: boolean
  excerpts: boolean
  invite?: { token: string; expires: number }
  devices: Map<string, Device>
  timeline: OfficeTimeline
  epoch: string
  aliases: Map<string, string>
  shape?: string
  snapshot?: OfficeSnapshot
  reading?: boolean
  invalid?: boolean
}

const token = () => randomBytes(32).toString('base64url')
const unavailable = (): OfficeControl => ({ origin: '', error: 'unavailable' })
const page =
  '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"><title>Office Live</title></head><body><div id="root"></div><script src="' +
  officePath +
  '/viewer.js"></script></body></html>'

// The DSH web server may serve this page to a browser without an owner login.
// No DSH cookies, access tokens, RPC bridge or agent handles are passed to the viewer.
export class OfficeLive {
  private starting = new Map<string, symbol>()
  private rooms = new Map<string, Room>()
  private unregister?: () => void
  private timer?: ReturnType<typeof setInterval>

  constructor(
    private readonly source: OfficeSource,
    private readonly server: () => OfficeWeb | undefined,
    private readonly asset = () => readFile(new URL('./office-viewer.iife.js', import.meta.url)),
  ) {}

  dispose() {
    this.starting.clear()
    this.rooms.clear()
    clearInterval(this.timer)
    this.timer = undefined
    this.unregister?.()
    this.unregister = undefined
  }

  private cleanup(now: number) {
    for (const [id, room] of this.rooms) {
      if (room.expires <= now) {
        this.rooms.delete(id)
        continue
      }
      if (room.invite && room.invite.expires <= now) room.invite = undefined
      for (const [key, device] of room.devices)
        if (!device.approved && device.deadline <= now) room.devices.delete(key)
    }
    if (!this.rooms.size && this.unregister) this.dispose()
  }

  private async refresh(id: string, room: Room) {
    if (room.reading) return
    room.reading = true
    try {
      const data = await this.source(id)
      if (this.rooms.get(id) !== room) return
      if (!data) {
        this.rooms.delete(id)
        return
      }
      const shape = JSON.stringify(data.members.map((m) => [m.id, m.generation]))
      if (room.shape !== shape) {
        room.epoch = randomUUID()
        room.aliases = new Map(data.members.map((m, i) => [m.id, 's' + (i + 1)]))
        room.timeline = new OfficeTimeline()
        room.shape = shape
        for (const d of room.devices.values()) d.after = 0
      }
      const members = data.members.map((m, i) => ({
        id: room.aliases.get(m.id)!,
        lead: m.lead,
        state: m.state,
        name: room.names ? m.name.slice(0, 80) : '#' + (i + 1),
      }))
      const edges = data.links.flatMap((link) => {
        const from = room.aliases.get(link.from),
          to = room.aliases.get(link.to)
        return from && to ? [{ from, to, report: !!link.report }] : []
      })
      const links = edges.filter((e) => !e.report).map(({ from, to }) => ({ from, to }))
      const now = Date.now()
      const notes = room.timeline.update(members, edges, now)
      const { room: scene, view, cast } = data.look
      room.snapshot = { epoch: room.epoch, now, look: { room: scene, view, cast }, members, links, notes }
      room.invalid = false
    } catch {
      room.invalid = true
    } finally {
      room.reading = false
    }
  }

  async manage(id: string, cmd: LiveCommand): Promise<OfficeControl> {
    const now = Date.now()
    this.cleanup(now)
    if (cmd.type === 'stop') {
      this.starting.delete(id)
      this.rooms.delete(id)
      this.cleanup(now)
    }
    const web = this.server()
    if (!web) return unavailable()
    let base: string
    try {
      base = web.getOrigin()
    } catch {
      return unavailable()
    }
    let room = this.rooms.get(id)
    if (cmd.type === 'start') {
      if (room || this.starting.has(id)) return { origin: base, error: 'invalid' }
      let url: URL
      try {
        url = new URL(cmd.origin || base)
      } catch {
        return { origin: base, error: 'invalid' }
      }
      // A trusted HTTPS gateway must preserve Host and serve this dedicated path.
      const local = ['127.0.0.1', '[::1]', 'localhost'].includes(url.hostname)
      if (
        url.username ||
        url.password ||
        url.pathname !== '/' ||
        url.search ||
        url.hash ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && local && url.origin === base))
      )
        return { origin: base, error: 'invalid' }
      if (this.rooms.size >= 16) return { origin: base, error: 'full' }
      const turn = Symbol()
      this.starting.set(id, turn)
      try {
        if (!(await this.source(id))) return unavailable()
        if (this.starting.get(id) !== turn) return { origin: base, error: 'expired' }
        if (!this.unregister) {
          this.unregister = web.register({
            path: officePath,
            kind: 'prefix',
            auth: 'anonymous',
            handler: (req, res) =>
              this.handle(req, res).catch(() => {
                if (!res.headersSent) res.writeHead(503)
                res.end()
              }),
          })
          this.timer = setInterval(() => {
            this.cleanup(Date.now())
            for (const [key, value] of this.rooms) {
              if ([...value.devices.values()].some((d) => d.approved && Date.now() - d.seen < 30_000))
                void this.refresh(key, value)
            }
          }, 1500)
          this.timer.unref()
        }
      } catch {
        return unavailable()
      } finally {
        if (this.starting.get(id) === turn) this.starting.delete(id)
      }
      room = {
        origin: url.origin,
        names: cmd.names,
        excerpts: cmd.excerpts,
        devices: new Map(),
        expires: now + 7200_000,
        timeline: new OfficeTimeline(),
        epoch: randomUUID(),
        aliases: new Map(),
      }
      this.rooms.set(id, room)
    }
    if (!room)
      return { origin: base, ...(!['status', 'stop'].includes(cmd.type) && { error: 'expired' as const }) }
    const origin = room.origin
    if (cmd.type === 'start' || cmd.type === 'invite') {
      if (room.devices.size >= 8) return { origin, error: 'full' }
      room.invite = { token: token(), expires: Math.min(room.expires, now + 120_000) }
    }
    if (cmd.type === 'approve' || cmd.type === 'remove') {
      const entry = [...room.devices].find(([, d]) => d.id === cmd.device)
      if (!entry) return { origin, error: 'expired' }
      if (cmd.type === 'remove') room.devices.delete(entry[0])
      else if (!entry[1].approved) {
        entry[1].approved = true
        entry[1].after = room.timeline.notes[0]?.seq ?? 0
        await this.refresh(id, room)
      }
    }
    if (cmd.type === 'share') {
      const from = room.aliases.get(cmd.seatId)
      if (!room.excerpts || !from || room.invalid || ![...room.devices.values()].some((d) => d.approved))
        return { origin, error: 'expired' }
      room.timeline.append({ from, at: now, kind: 'excerpt', text: cmd.text })
      if (room.snapshot) room.snapshot.notes = room.timeline.notes
    }
    return {
      origin,
      room: {
        expires: room.expires,
        names: room.names,
        excerpts: room.excerpts,
        ...(room.invite && {
          url: origin + officePath + '#' + room.invite.token,
          inviteExpires: room.invite.expires,
        }),
        devices: [...room.devices.values()].map(({ id, code, approved, seen }) => ({
          id,
          code,
          approved,
          seen,
        })),
      },
    }
  }

  private async handle(req: IncomingMessage, res: ServerResponse) {
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader(
      'Content-Security-Policy',
      "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    )
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    function reply(status: number, data?: unknown, mime = 'application/json') {
      res.writeHead(status, { 'Content-Type': mime + '; charset=utf-8' })
      res.end(mime === 'application/json' ? JSON.stringify(data) : data)
    }
    const now = Date.now()
    this.cleanup(now)
    const host = req.headers.host
    const same = (room: Room) => new URL(room.origin).host === host
    if (![...this.rooms.values()].some(same)) return reply(403)
    if (req.method === 'GET') {
      if (req.url === officePath) return reply(200, page, 'text/html')
      if (req.url === officePath + '/viewer.js') return reply(200, await this.asset(), 'text/javascript')
      return reply(404)
    }
    if (req.method !== 'POST') return reply(405)
    const key = req.headers['x-office-session']
    if (
      typeof key !== 'string' ||
      key.length !== 43 ||
      (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')
    )
      return reply(403)
    for (const [id, room] of this.rooms) {
      if (!same(room) || req.headers.origin !== room.origin) continue
      if (req.url === officePath + '/pair' && key === room.invite?.token) {
        room.invite = undefined
        const secret = token()
        let code: string
        do {
          code = String(randomInt(100000, 1000000))
        } while ([...room.devices.values()].some((d) => d.code === code))
        room.devices.set(secret, {
          id: randomUUID(),
          approved: false,
          seen: now,
          deadline: now + 120_000,
          code,
          after: 0,
        })
        return reply(200, { secret, code })
      }
      const device = room.devices.get(key)
      if (req.url !== officePath + '/state' || !device) continue
      const returning = now - device.seen >= 30_000
      device.seen = now
      if (!device.approved) return reply(202, { code: device.code })
      if (returning) {
        void this.refresh(id, room)
        return reply(503)
      }
      const value = room.snapshot
      if (!value || room.invalid || now - value.now > 12_000) return reply(503)
      return reply(200, {
        ...value,
        notes: value.notes.filter((n) => n.kind !== 'excerpt' || (room.excerpts && n.seq > device.after)),
      })
    }
    reply(403)
  }
}
