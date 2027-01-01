import { describe, expect, it } from 'vitest'
import {
  Commute,
  atWork,
  deskPitch,
  rowPitch,
  sideX,
  type Pose,
} from '../src/client/workbench/office/commute.js'
import { encodeModel, fetchMesh, loadAssets, readAsset } from '../src/client/workbench/office/assets.js'
import { inspectModel, clipKind, maxModelBytes } from '../src/shared/office-model.js'

import { Relay, stops, choreography } from '../src/client/workbench/office/relay.js'
import type { Actor } from '../src/client/workbench/office/sprites.js'
import { sampleGlb } from './fixtures/office-model.js'
import { capacity, plan } from '../src/client/workbench/office/scene.js'
import { layout, separateLabels } from '../src/client/workbench/office/layout.js'
import { Walkways, studioWalkways } from '../src/client/workbench/office/walkways.js'

describe('Office movement destinations', () => {
  it.each([false, true])(
    'routes between workstations and open areas without crossing desks (portrait %s)',
    (portrait) => {
      for (const n of [1, 3, 6, 14, 20]) {
        const { desks, span, d } = layout(n, portrait)
        const room = studioWalkways(desks, span, d, 7.1, 7.2)
        const patio = { x: 0, z: d / 2 + 3 }
        const coffee = { x: -span / 2 - 3.55, z: desks[0].z + 3.22 }
        const gallery = { x: 0, z: -d / 2 - 0.54 }
        for (const desk of desks) {
          const start = { x: desk.x + sideX, z: desk.z - 0.88 }
          expect(room.free(start)).toBe(true)
          for (const target of [patio, coffee, gallery]) {
            const route = room.route(start, target)
            expect(route.at(-1)).toEqual(target)
            expect(route.every((p, i) => room.free(p) && room.clear(route[i - 1] ?? start, p))).toBe(true)
          }
        }
        expect(room.nearest({ x: 100, z: 100 })).toBeUndefined()
        expect(room.free(room.nearest(desks[0])!)).toBe(true)
        expect(room.nearest(coffee, [coffee])).not.toEqual(coffee)
      }
    },
  )
  it('walks around a colleague when possible and keeps a way home in crowded aisles', () => {
    const start = { x: -4, z: 0 },
      end = { x: 4, z: 0 }
    const crowd = [start, { x: 0, z: 0 }]
    const corridor = (w: number) => new Walkways({ left: -5, right: 5, back: -w, front: w }, [])
    const detour = corridor(3).route(start, end, crowd)
    expect(detour.at(-1)).toEqual(end)
    expect(detour.some((p) => Math.abs(p.z) > 1)).toBe(true)
    expect(corridor(1).route(start, end, crowd)).toEqual([end])
  })
  it('lets an idle character walk, stay, change destination and return to work', () => {
    const { desks, span, d } = layout(14, false)
    const floor = studioWalkways(desks, span, d, 7.1, 7.2)
    const desk = desks[0]
    const walk = new Commute(2)
    const pin = { x: -6, z: d / 2 + 1 }
    const step = () => walk.step('seatIdle', 0.05, false, undefined, { floor, desk, pin })
    let p = step()
    expect(p.walk).toBeGreaterThan(0)
    for (let i = 0; i < 500; i++) {
      const next = step()
      expect(Math.hypot(next.x - p.x, next.z - p.z)).toBeLessThan(0.18)
      p = next
    }
    expect(p.walk).toBe(0)
    expect(p.x + desk.x).toBeCloseTo(pin.x)
    expect(p.z + desk.z).toBeCloseTo(pin.z)
    const other = { x: 4, z: -d / 2 }
    const changed = walk.step('seatIdle', 0.1, false, undefined, { floor, desk, pin: other })
    expect(changed.walk).toBeGreaterThan(0)
    for (let i = 0; i < 400; i++)
      p = walk.step('seatWorking', 0.05, false, undefined, { floor, desk, pin: other })
    expect(p.settled).toBe(true)
    expect(p.x).toBeCloseTo(-0.27)
  })
  it('moves immediately while paused, including in pixel view, and prevents greetings from taking over', () => {
    const grid = plan(1024, 720, 3)
    const actors: Actor[] = grid.desks.map((_, i) => ({
      id: 'member' + i,
      lead: !i,
      skin: i,
      state: 'seatIdle',
      cast: 'people',
    }))
    const pin = grid.drop(0.7, 0.55, actors[0].id, actors)!.position
    const walk = new Commute(0)
    const desk = grid.places[0]
    const pose = walk.step('seatIdle', 0, true, undefined, { desk, floor: grid.floor, pin })
    expect(pose.x + desk.x).toBeCloseTo(pin.x)
    expect(pose.z + desk.z).toBeCloseTo(pin.z)
    const relay = new Relay()
    const { desks, span, d } = layout(3, false)
    relay.plan(actors, desks, stops(desks, span, d), new Map(), 5, false)
    expect(relay.pair).toBeDefined()
    actors[0].pin = pin
    relay.plan(actors, desks, stops(desks, span, d), new Map(), 0.1, false)
    expect(relay.pair).toBeUndefined()
    expect(walk.step('seatIdle', 0, true, undefined, { desk, floor: grid.floor }).x).toBeCloseTo(sideX)
  })
})

describe('Office floors', () => {
  it('separates neighbouring labels while preserving the member order and other rows', () => {
    const [right, left, other] = separateLabels([
      { x: 151, y: 304, width: 82 },
      { x: 100, y: 310, width: 90 },
      { x: 108, y: 385, width: 90 },
    ])
    expect(right - left).toBeGreaterThan(86)
    expect(other).toBe(108)
  })

  it.each([false, true])('keeps all desks inside a growing floor (portrait %s)', (portrait) => {
    expect(capacity).toBe(20)
    const [width, height] = portrait ? [390, 844] : [1440, 900]
    let area = 0
    for (let n = 1; n <= capacity; n++) {
      const { desks, columns, rows, span, d } = layout(n, portrait)
      const pixel = plan(width, height, n)
      expect(desks).toHaveLength(n)
      expect(pixel.desks).toHaveLength(desks.length)
      expect(new Set(desks.map(({ x, z }) => [x, z].join())).size).toBe(desks.length)
      expect(new Set(pixel.desks.map(({ x, y }) => [x, y].join())).size).toBe(desks.length)
      expect(pixel.desks.every(({ x, y }) => x >= 84 && x <= pixel.w - 84 && y + 25 <= pixel.h)).toBe(true)
      expect(desks.every(({ x, z }) => Math.abs(x) + 3 < span / 2 && Math.abs(z) + 3.5 < d / 2)).toBe(true)
      expect(span * d).toBeGreaterThanOrEqual(area)
      area = span * d
      if (n === 20) expect([columns, rows]).toEqual(portrait ? [4, 5] : [5, 4])
    }
  })

  it.each([false, true])(
    'gives 20 people distinct breaks and a path back to work (portrait %s)',
    (portrait) => {
      const { desks, span, d } = layout(20, portrait)
      const paths = desks.map((_, i) => new Commute(i))
      for (let t = 0; t < 36; t++) {
        const goals = stops(desks, span, d, t)
        const points = goals.map((goal, i) => ({ x: goal.x + desks[i].x, z: goal.z + desks[i].z }))
        const safe = points.every((p, i) =>
          points.every((q, j) => i === j || Math.hypot(p.x - q.x, p.z - q.z) >= 1.8),
        )
        expect(safe).toBe(true)
      }
      const goals = stops(desks, span, d, 18)
      const advance = (state: 'seatIdle' | 'seatWorking') => {
        for (let n = 0; n < 260; n++) paths.forEach((p, i) => p.step(state, 0.05, false, goals[i]))
        return paths.map((p, i) => p.step(state, 0.05, false, goals[i]))
      }
      expect(advance('seatIdle').every((pose) => pose.arrived)).toBe(true)
      expect(advance('seatWorking').every((pose) => pose.settled && pose.chair === 0)).toBe(true)
    },
  )
})

describe('Office movement', () => {
  it('shares the greeting clock, pauses it, and cancels a handshake for a new task', () => {
    const { desks, span, d } = layout(2, false)
    const actors: Actor[] = desks.map((_, i) => ({
      id: 'member' + i,
      skin: i,
      cast: 'people',
      state: 'seatIdle',
      lead: !i,
    }))
    const relay = new Relay()
    const paths = actors.map((a) => new Commute(a.skin))
    const poses = new Map<string, Pose>()
    const seen = new Set<string>()
    function tick(t: number, paused = false) {
      const goals = stops(desks, span, d, t)
      relay.plan(actors, desks, goals, poses, 0.1, paused)
      actors.forEach((a, i) => poses.set(a.id, paths[i].step(a.state, 0.1, paused, goals[i])))
    }
    for (let n = 0; n < 1500; n++) {
      tick(n / 10)
      const a = poses.get(actors[0].id)!
      const b = poses.get(actors[1].id)!
      if (!a.greeting || a.beat < 1 || seen.has(a.greeting)) continue
      expect(a.greeting).toBe(b.greeting)
      expect(a.beat).toBe(b.beat)
      expect(a.arrived && b.arrived).toBe(true)
      const { wave, nod, grasp, hop } = choreography(a.beat, a.greeting, 1)
      expect([wave, nod, grasp, hop].filter((x) => x > 0)).toHaveLength(1)
      seen.add(a.greeting)
      if (a.greeting === 'handshake') {
        expect(grasp).toBe(1)
        tick(n / 10, true)
        expect(relay.pair?.elapsed).toBe(a.beat)
        actors[1].state = 'seatWorking'
        tick(n / 10)
        expect(relay.pair).toBeUndefined()
        expect(poses.get(actors[0].id)?.greeting).toBeUndefined()
        actors[1].state = 'seatIdle'
      }
      if (seen.size === 4) break
    }
    expect([...seen]).toEqual(['highFive', 'wave', 'handshake', 'nod'])
  })

  it('avoids contact gestures when a custom model has no matching clip', () => {
    const { desks, span, d } = layout(2, false)
    const actors: Actor[] = desks.map((_, i) => ({
      id: 'member' + i,
      skin: i,
      cast: 'people',
      state: 'seatIdle',
      lead: !i,
    }))
    actors[0].mesh = { revision: 'test', bytes: sampleGlb(), clips: ['idle', 'walk'] }
    const relay = new Relay()
    relay.plan(actors, desks, stops(desks, span, d), new Map(), 5, false)
    expect(relay.pair?.greeting).toBe('wave')
    actors[0].mesh.clips.push('highFive')
    const next = new Relay()
    next.plan(actors, desks, stops(desks, span, d), new Map(), 5, false)
    expect(next.pair?.greeting).toBe('highFive')
  })

  it('visits the café, balcony and rear gallery and only high-fives after both idle partners arrive', () => {
    const places = [
      { x: -deskPitch - 0.51, z: -rowPitch / 2 + 0.56 },
      { x: -0.51, z: -rowPitch / 2 + 0.56 },
      { x: -0.51, z: rowPitch / 2 + 0.56 },
    ]
    const span = deskPitch * 3 + 1.35,
      d = rowPitch * 2 + 2.88
    expect(stops(places, span, d)[0].cafe).toBe(true)
    expect(stops(places, span, d)[2].z + places[2].z).toBeGreaterThan(d / 2)
    expect(stops(places, span, d, 19)[1].z + places[1].z).toBeLessThan(-d / 2)
    const actors: Actor[] = places.map((_, i) => ({
      id: 'p' + i,
      skin: i,
      cast: 'people',
      state: i === 2 ? 'seatWorking' : 'seatIdle',
      lead: false,
    }))
    const paths = places.map((_, i) => new Commute(i)),
      poses = new Map<string, Pose>(),
      relay = new Relay()
    const tick = (n: number) => {
      const goals = stops(places, span, d, n * 0.05)
      relay.plan(actors, places, goals, poses, 0.05, false)
      actors.forEach((a, i) => poses.set(a.id, paths[i].step(a.state, 0.05, false, goals[i])))
    }
    let jumped = false
    for (let frame = 0; frame < 300; frame++) {
      tick(frame)
      const a = poses.get('p0')!,
        b = poses.get('p1')!
      if (choreography(a.beat).contact > 0.95) {
        expect(a.arrived && b.arrived && a.beat === b.beat).toBe(true)
        expect(a.x + places[0].x + 1.88).toBeCloseTo(b.x + places[1].x)
        expect(a.z + places[0].z).toBeCloseTo(b.z + places[1].z)
        jumped = choreography(a.beat).hop > 0.1
        break
      }
    }
    expect(jumped).toBe(true)
    actors[1].state = 'seatWorking'
    tick(301)
    expect(relay.pair).toBeUndefined()
    for (let n = 302; n < 500; n++) tick(n)
    expect(poses.get('p1')?.settled).toBe(true)
    expect(relay.pair).toBeUndefined()
  })
  it('uses the desk only for real work and shows accurate static poses with motion off', () => {
    const c = new Commute(9)
    for (const state of [
      'seatWorking',
      'seatIdle',
      'seatApproval',
      'seatUnread',
      'seatDelegated',
      'archived',
      'resetting',
      'seatBackgroundJob',
    ] as const) {
      const p = c.step(state, 0.06, true)
      expect(p.settled).toBe(atWork(state))
      expect(p.standing).toBe(atWork(state) ? 0 : 1)
      expect(p.walk).toBe(0)
    }
  })
  it('reverses mid-walk, clears each desk, staggers rests and returns to the original chair', () => {
    const paths = Array.from({ length: 6 }, (_, i) => new Commute(5 + i))
    let prev: Pose[] = [],
      walked = false,
      returned = false
    const stops = new Set<number>()
    for (let n = 0; n < 490; n++) {
      const poses = paths.map((c, i) =>
        c.step(n < 6 || (n > 35 && n < 43) || n > 425 ? 'seatWorking' : 'seatIdle', 0.064),
      )
      poses.forEach((p, i) => {
        if (prev.length && Math.hypot(p.x - prev[i].x, p.z - prev[i].z) > 0.225) throw Error('jump')
        if (p.standing === 1 && p.x < 2.12 && p.z > -0.61) throw Error('crossed a desk')
        if (p.walk > 0.1) walked = true
        if (n > 425 && p.walk > 0.1) returned = true
        if (p.resting) stops.add(p.z)
        for (let j = 0; j < i; j++) {
          const x = p.x - poses[j].x + ((i % 3) - (j % 3)) * deskPitch
          const z = p.z - poses[j].z + (Math.floor(i / 3) - Math.floor(j / 3)) * rowPitch
          if (Math.hypot(x, z) < 1.29) throw Error('overlapping walk routes')
        }
      })
      prev = poses
    }
    expect(walked && returned).toBe(true)
    expect(stops.size).toBeGreaterThan(3)
    expect(prev.every((p) => p.settled && p.chair === 0 && p.x === -0.27)).toBe(true)
  })
})
describe('Office GLB', () => {
  it('recovers a transient read failure and null reply without rereading the first part', async () => {
    const model = sampleGlb()
    const chunks = encodeModel(model)
    const reads: number[] = []
    const loaded = await fetchMesh({ revision: 'saved', parts: chunks.length }, async (part) => {
      reads.push(part)
      if (reads.length === 2) throw Error('offline')
      if (reads.length === 3) return null
      return chunks[part]
    })
    expect(reads).toEqual([0, 1, 1, 1])
    expect(Buffer.compare(loaded.bytes, model)).toBe(0)
  })

  it('separates inaccessible, missing and invalid data and caps retries', async () => {
    let calls = 0
    await expect(
      readAsset(async () => {
        calls++
        throw Error('unavailable')
      }),
    ).rejects.toMatchObject({ issue: 'read' })
    expect(calls).toBe(3)
    const ref = { revision: 'saved', parts: 1 }
    await expect(fetchMesh(ref, async () => null)).rejects.toMatchObject({ issue: 'missing' })
    await expect(fetchMesh(ref, async () => '!!!')).rejects.toMatchObject({ issue: 'invalid' })
    await expect(fetchMesh(ref, async () => btoa('other'))).rejects.toMatchObject({ issue: 'invalid' })
  })

  it('bounds transfers, isolates one broken seat and only reads failed or replaced revisions again', async () => {
    const refs = Array.from({ length: 14 }, (_, i) => ({ seatId: String(i), revision: 'rev-' + i }))
    const { signal } = new AbortController()
    let active = 0
    let peak = 0
    const first = await loadAssets(
      refs,
      async (ref) => {
        peak = Math.max(++active, peak)
        await Promise.resolve()
        active--
        if (ref.seatId === '9') throw Error('offline')
        return ref.revision
      },
      undefined,
      signal,
    )
    expect(peak).toBe(3)
    expect(first.size).toBe(14)
    expect(first.get('9')?.issue).toBe('read')
    refs[5].revision = 'new'
    const retried: string[] = []
    const second = await loadAssets(
      refs,
      async (ref) => {
        retried.push(ref.seatId)
        return ref.revision
      },
      first,
      signal,
    )
    expect(retried.sort()).toEqual(['5', '9'])
    expect(second.get('5')?.data).toBe('new')
    expect(second.get('9')?.data).toBe('rev-9')
    expect(second.get('0')).toBe(first.get('0'))
  })

  it('does not fetch another part or start queued work after leaving a floor', async () => {
    const controller = new AbortController()
    const reads: number[] = []
    const refs = Array.from({ length: 20 }, (_, i) => ({ seatId: String(i), revision: 'v', parts: 2 }))
    const result = await loadAssets(
      refs,
      (ref, signal) =>
        fetchMesh(
          ref,
          async (part) => {
            reads.push(part)
            controller.abort()
            return 'AAAA'
          },
          signal,
        ),
      undefined,
      controller.signal,
    )
    expect(reads).toEqual([0])
    expect(result.size).toBe(0)
  })

  it('round trips a binary file in bounded parts and selects named animation clips', async () => {
    const model = sampleGlb()
    const chunks = encodeModel(model)
    expect(chunks).toHaveLength(2)
    const loaded = await fetchMesh({ revision: 'model', parts: chunks.length }, async (i) => chunks[i])
    expect(Buffer.compare(loaded.bytes, model)).toBe(0)
    expect(['Idle', 'Walking', 'Typing', 'Dance'].map(clipKind)).toEqual(['idle', 'walk', 'sit', undefined])
    expect(['HandShake', 'Wave', 'Nod', 'High Five', '握手', '挥手', '点头', '击掌'].map(clipKind)).toEqual([
      'handshake',
      'wave',
      'nod',
      'highFive',
      'handshake',
      'wave',
      'nod',
      'highFive',
    ])
  })
  it('rejects external resources, compressed geometry, cycles, malformed and oversized files', () => {
    for (const input of [
      sampleGlb({ images: [{ uri: 'https://example.org/p.png' }] }),
      sampleGlb({ extensions: { KHR_draco_mesh_compression: {} } }),
      sampleGlb({ nodes: [{ children: [0] }] }),
      new Uint8Array(maxModelBytes + 1),
      sampleGlb().subarray(0, 160),
    ]) {
      expect(() => inspectModel(input)).toThrow()
    }
  })
})
