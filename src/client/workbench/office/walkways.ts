import type { Location } from './relay.js'

type Box = { left: number; right: number; back: number; front: number }
const distance = (a: Location, b: Location) => Math.hypot(b.x - a.x, b.z - a.z)
const inside = (p: Location, b: Box) => p.x > b.left && p.x < b.right && p.z > b.back && p.z < b.front

// Keep a little clearance in each furniture box, so its edges are walkable.
function crosses(a: Location, b: Location, box: Box) {
  let lo = 0,
    hi = 1
  for (const axis of ['x', 'z'] as const) {
    const start = a[axis],
      delta = b[axis] - start
    const min = axis === 'x' ? box.left : box.back
    const max = axis === 'x' ? box.right : box.front
    if (Math.abs(delta) < 1e-7) {
      if (start <= min + 1e-7 || start >= max - 1e-7) return false
    } else {
      const u = (min - start) / delta,
        v = (max - start) / delta
      lo = Math.max(lo, Math.min(u, v))
      hi = Math.min(hi, Math.max(u, v))
    }
  }
  return hi - lo > 1e-7
}

export class Walkways {
  private corners: Location[]
  constructor(
    private bounds: Box,
    private obstacles: Box[],
  ) {
    this.corners = obstacles
      .flatMap(({ left, right, back, front }) =>
        [left, right].flatMap((x) => [back, front].map((z) => ({ x, z }))),
      )
      .filter((p) => this.free(p))
  }
  free(point: Location) {
    return inside(point, this.bounds) && !this.obstacles.some((b) => inside(point, b))
  }
  nearest(point: Location, occupied: Location[] = []) {
    const valid = (p: Location) => this.free(p) && occupied.every((other) => distance(p, other) >= 1.67)
    if (valid(point)) return point
    // Snap a drop on a chair or colleague to the nearest free patch of floor.
    for (let ring = 1; ring <= 9; ring++) {
      for (let i = 0; i < 24; i++) {
        const angle = (i * Math.PI) / 12
        const p = { x: point.x + ring * 0.32 * Math.sin(angle), z: point.z + ring * 0.32 * Math.cos(angle) }
        if (valid(p)) return p
      }
    }
  }
  clear(a: Location, b: Location) {
    return !this.obstacles.some((box) => crosses(a, b, box))
  }
  // Visibility graph over the corners. Only solve when given a new destination.
  route(from: Location, to: Location, people?: Iterable<Location>): Location[] {
    // Route around people currently standing in the aisle where possible.
    // A crowd must never strand a member or prevent a return to their desk.
    if (people) {
      const occupied: Box[] = []
      for (const p of people) {
        if (!this.free(p)) continue
        const box = { left: p.x - 1.4, right: p.x + 1.4, back: p.z - 1.4, front: p.z + 1.4 }
        if (!inside(from, box) && !inside(to, box)) occupied.push(box)
      }
      if (occupied.length) {
        const detour = new Walkways(this.bounds, [...this.obstacles, ...occupied]).route(from, to)
        if (detour.length) return detour
      }
    }
    if (this.clear(from, to)) return [to]
    const points = [from, to, ...this.corners]
    const costs = points.map(() => Infinity)
    const parents = points.map(() => -1)
    const visited = new Set<number>()
    costs[0] = 0
    for (;;) {
      let best = -1,
        score = Infinity
      for (let i = 0; i < points.length; i++) {
        if (visited.has(i)) continue
        const estimate = costs[i] + distance(points[i], to)
        if (estimate < score) {
          best = i
          score = estimate
        }
      }
      if (best < 0) return []
      if (best === 1) {
        const result: Location[] = []
        for (let i = 1; i > 0; i = parents[i]) result.unshift(points[i])
        return result
      }
      visited.add(best)
      const a = points[best]
      for (let i = 1; i < points.length; i++) {
        if (visited.has(i)) continue
        const cost = costs[best] + distance(a, points[i])
        if (cost < costs[i] && this.clear(a, points[i])) {
          costs[i] = cost
          parents[i] = best
        }
      }
    }
  }
}

export function studioWalkways(desks: Location[], span: number, d: number, wing: number, deck: number) {
  const edge = span / 2,
    half = edge + wing,
    end = d / 2
  const boxes: Box[] = desks.map(({ x, z }) => ({
    left: x - 2.35,
    right: x + 2.35,
    back: z - 2.58,
    front: z + 2.14,
  }))
  for (const sign of [-1, 1]) {
    const side = sign * (edge + wing / 2)
    for (const z of new Set(desks.map((desk) => desk.z))) {
      boxes.push({
        left: side - wing / 2 - 0.6,
        right: side + wing / 2 + 0.6,
        back: z - 2.34,
        front: z + 2.33,
      })
    }
    // Terrace benches, planters and parasols.
    for (const [x, width, z, depth] of [
      [5.4, 2.94, 4.25, 1.55],
      [half * 0.68, 2.4, 6.1, 1],
      [half - 2.2, 2.19, 3.3, 1.51],
    ]) {
      boxes.push({
        left: sign * x - width,
        right: sign * x + width,
        back: end + z - depth,
        front: end + z + depth,
      })
    }
  }
  // The gallery has a shared aisle across the front of the three furnished bays.
  return new Walkways(
    { left: -half + 0.84, right: half - 0.84, back: -end - 1.48, front: end + deck - 0.87 },
    boxes,
  )
}
