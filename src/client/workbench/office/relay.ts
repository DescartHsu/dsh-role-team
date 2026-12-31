import type { Destination, Pose } from './commute.js'
import type { Actor } from './sprites.js'
import { rowPitch, crossing, sideX } from './commute.js'

export type Location = { x: number; z: number }
type Pair = { left: string; right: string; elapsed: number; center: Location }
export function stops(people: Location[], span: number, depth: number, time = 0) {
  return people.map(({ x, z }, i): Destination => {
    const rear = z < -1
    const visit = Math.floor((time + i * 2.17) / 18) % 2
    const far = depth / 2
    if (visit && rear) {
      const xGoal = x < -2.8 ? -span * 0.52 : x > 2 ? span * 0.52 : 0
      return { x: xGoal - x, z: -far - 0.536 - z, face: x < 0 ? 0.367 : -0.367 }
    }
    if (visit && z > 1.2) return { x: sideX, z: far + 1.22 - z, face: 0.316 }
    if (x < -2.8 || people.length === 1) return { x: -span / 2 - 2.92 - x, z: crossing, face: -0.36, cafe: true }
    if (x > 2 && z < 1) return { x: span / 2 + 2.69 - x, z: crossing, face: -0.5 }
    if (z > 1.2) return { x: sideX, z: far + 1.37 - z, face: i % 2 ? 0.26 : -0.38 }
    return { x: sideX, z: -2.07, face: 0.5 }
  })
}

// Use a shared cross aisle between two rows, or the open front deck. Only
// truly idle people join. A task or approval immediately releases both.
export class Relay {
  pair?: Pair
  private delay = 4
  private cursor = 0
  plan(
    actors: Actor[],
    places: Location[],
    goals: Destination[],
    poses: Map<string, Pose>,
    dt: number,
    paused: boolean,
  ) {
    const free = actors.flatMap((a, i) => (a.state === 'seatIdle' && !a.mesh ? [i] : []))
    const index = (id: string) => actors.findIndex((a) => a.id === id)
    if (this.pair) {
      const { left, right } = this.pair
      if (!free.includes(index(left)) || !free.includes(index(right))) {
        this.pair = undefined
        this.delay = 3.5
      }
    }
    if (paused && !this.pair) return
    if (!this.pair && free.length > 1) {
      this.delay -= dt
      if (this.delay > 0) return
      let a = free[this.cursor % free.length]
      const bIndex = free.findIndex((i) => i === a)
      const next = [...free.slice(bIndex + 1), ...free.slice(0, bIndex)].find(
        (i) => Math.abs(places[i].z - places[a].z) <= rowPitch + 0.01,
      )
      this.cursor++
      if (next === undefined) {
        this.delay = 0.8
        return
      }
      let b = next
      if (places[a].x > places[b].x) [a, b] = [b, a]
      const pa = places[a],
        pb = places[b]
      const x = (pa.x + pb.x) / 2 + (pa.x === pb.x ? 1.45 : 0)
      const z = Math.min(pa.z, pb.z) + crossing
      this.pair = { left: actors[a].id, right: actors[b].id, center: { x, z }, elapsed: -1 }
    }
    const pair = this.pair
    if (!pair) return
    const { left, right, center } = pair
    if (pair.elapsed < 0) {
      const here = (id: string, side: number) => {
        const p = poses.get(id),
          place = places[index(id)]
        return (
          p?.arrived &&
          p.side === side &&
          Math.abs(p.x + place.x - center.x + side * 0.94) < 0.015 &&
          Math.abs(p.z + place.z - center.z) < 0.015
        )
      }
      if (here(left, 1) && here(right, -1)) pair.elapsed = 0
    } else pair.elapsed += dt
    if (pair.elapsed > 3.44) {
      this.pair = undefined
      this.delay = free.length > 2 ? 2.1 : 12.5
      return
    }
    for (const id of [left, right]) {
      const i = index(id),
        p = places[i],
        side = id === left ? 1 : -1
      goals[i] = {
        x: center.x - p.x - side * 0.94,
        z: center.z - p.z,
        face: side * 0.83,
        side,
        beat: pair.elapsed,
      }
    }
  }
}
export function choreography(beat: number) {
  const cycle = (t: number) => {
    const x = Math.max(0, Math.min(1, t))
    return x * x * (3 - 2 * x)
  }
  const beatTime = beat < 1.64 ? beat - 0.99 : beat - 2.35
  const launch = Math.max(0, 1 - (beatTime / 0.293) ** 2)
  const dip = Math.max(0, 1 - Math.abs((Math.abs(beatTime) - 0.357) / 0.165))
  const lift = cycle((beatTime + 0.47) / 0.394) * (1 - cycle((beatTime - 0.104) / 0.394))
  const contact = cycle((beatTime + 0.2) / 0.172) * (1 - cycle((beatTime - 0.084) / 0.176))
  return { hop: 0.236 * launch, bend: 0.111 * dip, lift, contact, beatTime }
}
