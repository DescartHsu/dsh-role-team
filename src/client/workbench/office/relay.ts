import type { Destination, Pose } from './commute.js'
import type { Actor } from './sprites.js'
import { deskPitch, rowPitch, crossing, sideX } from './commute.js'
import { greetings, type Greeting } from '../../../shared/office-model.js'

export type Location = { x: number; z: number }
type Pair = { left: string; right: string; elapsed: number; center: Location; greeting: Greeting }
export const greetingDuration = 3.44

function chooseGreeting(a: Actor, b: Actor, index: number): Greeting {
  const kind = greetings[index % greetings.length]
  // Physical contact needs a matching clip on both imported figures.
  if (kind !== 'highFive' && kind !== 'handshake') return kind
  if ([a, b].every((m) => !m.mesh || m.mesh.clips.includes(kind))) return kind
  return kind === 'highFive' ? 'wave' : 'nod'
}
export function stops(people: Location[], span: number, depth: number, time = 0) {
  const far = depth / 2
  const edge = span / 2 - deskPitch
  return people.map(({ x, z }, i): Destination => {
    // Only the outside rows travel to the gallery or the deck. Each column
    // gets a distinct stop, so nobody crosses another row's desk to get there.
    const rear = z + far < rowPitch
    const front = far - z < rowPitch
    const visit = Math.floor((time + i * 2.17) / 18) % 2
    if (visit && rear) return { x: 0.51, z: -far - 0.536 - z, face: x < 0 ? 0.367 : -0.367 }
    if (front && (visit || Math.abs(x) < edge))
      return { x: visit ? 0.51 : sideX, z: far + 1.22 - z, face: i % 2 ? 0.26 : -0.38 }
    if (x < -edge || people.length === 1)
      return { x: -span / 2 - 3.55 - x, z: crossing, face: -0.36, cafe: true }
    if (x > edge) return { x: span / 2 + 3.55 - x, z: crossing, face: -0.5 }
    return visit ? { x: 0.51, z: crossing, face: -0.36 } : { x: sideX, z: -2.07, face: 0.5 }
  })
}

// Use a shared cross aisle between two rows, or the open front deck. Only
// truly idle people join. A task or approval immediately releases both.
export class Relay {
  pair?: Pair
  private delay = 4
  private cursor = 0
  private encounters = 0
  plan(
    actors: Actor[],
    places: Location[],
    goals: Destination[],
    poses: Map<string, Pose>,
    dt: number,
    paused: boolean,
  ) {
    const free = actors.flatMap((a, i) => (a.state === 'seatIdle' && !a.pin ? [i] : []))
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
      const others = [...free.slice(bIndex + 1), ...free.slice(0, bIndex)]
      const next =
        others.find(
          (i) => places[i].z === places[a].z && Math.abs(places[i].x - places[a].x) <= deskPitch + 0.01,
        ) ?? others.find((i) => Math.abs(places[i].z - places[a].z) <= rowPitch + 0.01)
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
      const greeting = chooseGreeting(actors[a], actors[b], this.encounters++)
      this.pair = { left: actors[a].id, right: actors[b].id, center: { x, z }, elapsed: -1, greeting }
    }
    const pair = this.pair
    if (!pair) return
    const { left, right, center, greeting } = pair
    const gap = greeting === 'wave' ? 1.49 : greeting === 'nod' ? 1.23 : 0.94
    if (!paused && pair.elapsed < 0) {
      const here = (id: string, side: number) => {
        const p = poses.get(id),
          place = places[index(id)]
        return (
          p?.arrived &&
          p.side === side &&
          Math.abs(p.x + place.x - center.x + side * gap) < 0.015 &&
          Math.abs(p.z + place.z - center.z) < 0.015
        )
      }
      if (here(left, 1) && here(right, -1)) pair.elapsed = 0
    } else if (!paused) pair.elapsed += dt
    if (pair.elapsed > greetingDuration) {
      this.pair = undefined
      this.delay = free.length > 2 ? 2.1 : 12.5
      return
    }
    for (const id of [left, right]) {
      const i = index(id),
        p = places[i],
        side = id === left ? 1 : -1
      goals[i] = {
        x: center.x - p.x - side * gap,
        z: center.z - p.z,
        face: side * (greeting === 'handshake' ? 1.44 : greeting === 'wave' ? 0.66 : 0.83),
        greeting,
        side,
        beat: pair.elapsed,
      }
    }
  }
}
export function choreography(beat: number, greeting: Greeting = 'highFive', side = 1) {
  const cycle = (t: number) => {
    const x = Math.max(0, Math.min(1, t))
    return x * x * (3 - 2 * x)
  }
  // Acknowledgements follow the initiator a fraction of a second later.
  // Contact gestures instead follow the same clock on both figures.
  const local = beat - (side < 0 ? 0.38 : 0)
  const wave = greeting === 'wave' ? cycle((local - 0.18) / 0.42) * cycle((2.62 - local) / 0.46) : 0
  const nod =
    greeting === 'nod'
      ? cycle((local - 0.24) / 0.36) *
        cycle((2.29 - local) / 0.54) *
        (0.62 - 0.38 * Math.cos((local - 0.24) * 6.8))
      : 0
  const grasp = greeting === 'handshake' ? cycle((beat - 0.21) / 0.61) * cycle((2.96 - beat) / 0.62) : 0
  const shake = Math.sin((beat - 0.82) * 8.28) * cycle((beat - 0.82) / 0.18) * cycle((2.34 - beat) / 0.18)
  const beatTime = greeting !== 'highFive' ? -1 : beat < 1.64 ? beat - 0.99 : beat - 2.35
  const launch = Math.max(0, 1 - (beatTime / 0.293) ** 2)
  const dip = Math.max(0, 1 - Math.abs((Math.abs(beatTime) - 0.357) / 0.165))
  const lift = cycle((beatTime + 0.47) / 0.394) * (1 - cycle((beatTime - 0.104) / 0.394))
  const contact = cycle((beatTime + 0.2) / 0.172) * (1 - cycle((beatTime - 0.084) / 0.176))
  return {
    hop: 0.236 * launch,
    bend: 0.111 * dip,
    lift,
    contact,
    beatTime,
    wave,
    local,
    nod,
    grasp,
    shake: shake * grasp,
  }
}
