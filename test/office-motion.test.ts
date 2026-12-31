import { describe, expect, it } from 'vitest'
import { Commute, atWork, deskPitch, rowPitch, type Pose } from '../src/client/workbench/office/commute.js'
import { encodeModel, fetchMesh } from '../src/client/workbench/office/assets.js'
import { inspectModel, clipKind, maxModelBytes } from '../src/shared/office-model.js'

import { Relay, stops, choreography } from '../src/client/workbench/office/relay.js'
import type { Actor } from '../src/client/workbench/office/sprites.js'
import { sampleGlb } from './fixtures/office-model.js'
describe('Office movement', () => {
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
  it('round trips a binary file in bounded parts and selects named animation clips', async () => {
    const model = sampleGlb()
    const chunks = encodeModel(model)
    expect(chunks).toHaveLength(2)
    const loaded = await fetchMesh({ revision: 'model', parts: chunks.length }, async (i) => chunks[i])
    expect(Buffer.compare(loaded.bytes, model)).toBe(0)
    expect(['Idle', 'Walking', 'Typing', 'Dance'].map(clipKind)).toEqual(['idle', 'walk', 'sit', undefined])
    await expect(fetchMesh({ revision: 'missing', parts: 2 }, async () => null)).rejects.toThrow()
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
