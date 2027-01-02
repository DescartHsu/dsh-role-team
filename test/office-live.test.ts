import { OfficeReports } from '../src/host/office-reports.js'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import { afterEach, describe, expect, it } from 'vitest'
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { OfficeLive, type OfficeWeb } from '../src/host/office-live.js'
import type { OfficeSource } from '../src/host/office-source.js'
import { OfficeTimeline } from '../src/shared/office-timeline.js'
import { officePath, type OfficeSnapshot } from '../src/shared/office-live.js'

const stops: Array<() => void> = []
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
})
async function setup() {
  let route: Parameters<OfficeWeb['register']>[0] | undefined
  const server = createServer((req, res) => {
    if (!route) return res.writeHead(404).end()
    void route.handler(req, res)
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  const web: OfficeWeb = {
    getOrigin: () => origin,
    register(r) {
      route = r
      return () => {
        route = undefined
      }
    },
  }
  const source: OfficeSource = async () => ({
    members: [
      { id: 'hidden-leader', name: 'Demo Leader', state: 'seatWorking', lead: true, generation: 1 },
      { id: 'hidden-second', name: 'Demo Assistant', state: 'seatApproval', lead: false, generation: 1 },
    ],
    look: { room: 'harbor', cast: 'people', view: '3d' },
    links: [{ from: 'hidden-leader', to: 'hidden-second', report: true }],
  })
  const live = new OfficeLive(
    source,
    () => web,
    async () => Buffer.from('fixture'),
  )
  stops.push(() => {
    live.dispose()
    server.close()
    server.closeAllConnections()
  })
  const url = origin + officePath
  const send = (path: string, key: string, site = origin) =>
    fetch(url + path, { method: 'POST', headers: { origin: site, 'x-office-session': key } })
  const start = async (id: string, excerpts = false) => {
    const data = await live.manage(id, { type: 'start', origin, names: false, excerpts })
    return new URL(data.room!.url!).hash.slice(1)
  }
  const pair = async (id: string, key: string) => {
    const result = await send('/pair', key)
    expect(result.status).toBe(200)
    const { secret, code } = (await result.json()) as { secret: string; code: string }
    const status = await live.manage(id, { type: 'status' })
    const device = status.room!.devices.find((d) => d.code === code)!
    expect(JSON.stringify(status)).not.toContain(secret)
    return { device: device.id, secret }
  }
  return { live, url, send, start, pair }
}

describe('read-only office', () => {
  it('keeps the endpoint disabled until enabled and requires a single-use invitation plus owner approval', async () => {
    const { live, url, send, start, pair } = await setup()
    expect((await fetch(url)).status).toBe(404)
    const key = await start('a')
    expect((await send('/pair', key, 'https://example.invalid')).status).toBe(403)
    const { device, secret } = await pair('a', key)
    expect((await send('/pair', key)).status).toBe(403)
    const pending = await send('/state', secret)
    expect(pending.status).toBe(202)
    expect(Object.keys((await pending.json()) as object)).toEqual(['code'])
    expect((await send('/execute', secret)).status).toBe(403)
    expect((await send('/state', key)).status).toBe(403)
    await live.manage('a', { type: 'approve', device })
    const data = (await (await send('/state', secret)).json()) as OfficeSnapshot
    expect(data.members.map((m) => m.name)).toEqual(['#1', '#2'])
    expect(data.notes.some((n) => n.kind === 'seatApproval')).toBe(true)
    expect(JSON.stringify(data)).not.toMatch(/Demo|hidden|generation|sessionId|workspace|summary/)
    expect(
      (await live.manage('a', { type: 'share', seatId: 'hidden-leader', text: 'Reviewed' })).error,
    ).toBeDefined()
    expect((await send('/state', secret, 'https://example.invalid')).status).toBe(403)
    await live.manage('a', { type: 'remove', device })
    expect((await send('/state', secret)).status).toBe(403)
    await live.manage('a', { type: 'stop' })
    expect((await fetch(url)).status).toBe(404)
  })
  it('does not leak manually shared excerpts between teams or to subsequently paired devices', async () => {
    const { live, send, start, pair } = await setup()
    const a = await pair('a', await start('a', true)),
      b = await pair('b', await start('b'))
    expect((await live.manage('b', { type: 'approve', device: a.device })).error).toBeDefined()
    await live.manage('a', { type: 'approve', device: a.device })
    await live.manage('b', { type: 'approve', device: b.device })
    await live.manage('a', { type: 'share', seatId: 'hidden-leader', text: 'Reviewed excerpt' })
    const next = await live.manage('a', { type: 'invite' })
    const c = await pair('a', new URL(next.room!.url!).hash.slice(1))
    await live.manage('a', { type: 'approve', device: c.device })
    expect(await (await send('/state', a.secret)).text()).toContain('Reviewed excerpt')
    for (const d of [b, c])
      expect(await (await send('/state', d.secret)).text()).not.toContain('Reviewed excerpt')
    await live.manage('a', { type: 'stop' })
    expect((await send('/state', a.secret)).status).toBe(403)
    expect((await send('/state', b.secret)).status).toBe(200)
  })
  it('rejects non-local HTTP, credentials and arbitrary paths', async () => {
    const { live } = await setup()
    for (const origin of [
      'http://example.invalid',
      'https://example.invalid/other',
      'https://user@example.invalid',
    ])
      expect((await live.manage('a', { type: 'start', origin, names: true, excerpts: true })).error).toBe(
        'invalid',
      )
  })
  it('deduplicates events, attributes replies to the speaker, and expires history', () => {
    const timeline = new OfficeTimeline()
    const members = [
      { id: 'a', state: 'seatIdle' as const },
      { id: 'b', state: 'seatWorking' as const },
    ]
    const links = [{ from: 'b', to: 'a', summary: '  Checked  data  ', report: true }]
    const notes = timeline.update(members, links, 5)
    expect(notes).toHaveLength(2)
    expect(notes[0]).toMatchObject({ kind: 'report', from: 'b', to: 'a', text: 'Checked data' })
    expect(timeline.update(members, links, 100)).toEqual(notes)
    expect(timeline.update(members, links, 301000)).toEqual([])
    expect(timeline.update([{ id: 'b', state: 'seatIdle' }], [], 301001)[0].kind).toBe('ended')
  })
})

describe('owner office report feed', () => {
  it('displays completed parent deliveries once, never DMs, partial messages, or stale sessions', () => {
    const feed = new OfficeReports()
    const seats = [
      { seatId: 'a', currentSessionId: 'parent', parentSeatId: null, status: 'active' },
      { seatId: 'b', currentSessionId: 'child', parentSeatId: 'a', status: 'active' },
    ]
    const report = (
      id: string,
      kind = 'settlement',
      message = '[Assistant (gen 1) · turn 3 · agent · completed]\nChecked values',
    ) =>
      ({
        type: 'user/message',
        data: {
          id,
          source: {
            kind: 'agent-message',
            deliveryKind: kind,
            senderSessionId: 'child',
            senderSeatId: 'b',
            turn: 3,
          },
          content: [
            { type: 'text', text: message },
            { type: 'reasoning', text: 'not-visible' },
          ],
        },
      }) as unknown as SessionEvent
    try {
      feed.receive('parent', report('before'))
      expect(feed.read('room', seats)).toEqual([])
      feed.receive('parent', report('direct', 'direct', 'private'))
      feed.receive(
        'parent',
        report(
          'partial',
          'settlement',
          '[Assistant (gen 1) · turn 3 · agent · completed · partial result]\nDraft',
        ),
      )
      feed.receive('other', report('wrong'))
      feed.receive('parent', report('r1'))
      feed.receive('parent', report('r1'))
      expect(feed.read('room', seats)).toEqual([
        expect.objectContaining({ from: 'b', to: 'a', text: 'Checked values' }),
      ])
      const next = [seats[0], { ...seats[1], currentSessionId: 'replacement' }]
      expect(feed.read('room', next)).toEqual([])
      feed.receive('parent', report('r2'))
      expect(feed.read('room', next)).toEqual([])
    } finally {
      feed.dispose()
    }
  })
})
