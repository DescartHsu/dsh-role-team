import type { OfficeState } from './sprites.js'
import type { Greeting } from '../../../shared/office-model.js'
import type { Location } from './relay.js'
import type { Walkways } from './walkways.js'

export function atWork(state: OfficeState) {
  return state === 'seatWorking' || state === 'seatBackgroundJob'
}
export function canPlace(state: OfficeState) {
  return state === 'seatIdle' || state === 'seatUnread'
}

export const deskPitch = 6.1,
  rowPitch = 7.36,
  crossing = 3.22
const clamp = (x: number) => Math.min(1, Math.max(0, x))
const ease = (x: number) => clamp(x) ** 2 * (3 - 2 * clamp(x))
const move = (a: number, b: number, delta: number) => a + Math.sign(b - a) * Math.min(Math.abs(b - a), delta)
const turn = (a: number, b: number, delta: number) =>
  move(a, a + Math.atan2(Math.sin(b - a), Math.cos(b - a)), delta)
export const sideX = 3.02
const originX = -0.27,
  lane = sideX - originX
const total = lane + 0.96

// Each workstation owns an L-shaped route. Its side aisle does not intersect
// a neighbour's chair, even when the whole team leaves or returns together.
// Independent approach and aisle distances allow reversals from any frame.
export type Destination = {
  x: number
  z: number
  face: number
  cafe?: boolean
  side?: number
  beat?: number
  greeting?: Greeting
}
export class Commute {
  private trip?: { target?: Location; waypoints: Location[] }
  private phase = 0
  private aisle = 0
  private cross = 0
  private delay = 0
  private wait = 0
  private stop = 0
  private heading = 0
  private stride = 0
  private blend = 0
  private fresh = true
  private desk = false
  constructor(private seed: number) {}
  step(
    state: OfficeState,
    seconds: number,
    paused = false,
    goal?: Destination,
    guide?: { floor: Walkways; desk: Location; pin?: Location; people?: ReadonlyMap<string, Location> },
  ) {
    const dt = Math.min(Math.max(seconds, 0), 0.16)
    const work = atWork(state)
    const rest = this.seed % 3 === 0 ? 0.87 : this.seed % 3 === 1 ? 1.35 : 0.4
    if (this.fresh || (paused && this.desk !== work)) {
      this.trip = undefined
      this.phase = work ? 0 : total
      this.aisle = work ? 0 : rest
      this.cross = 0
      this.delay = goal?.side ? 0 : (this.seed % 9) * 0.19
      this.wait = 3 + (this.seed % 6)
      this.heading = work ? 0 : -0.31
      this.blend = 0
      this.fresh = false
    }
    this.desk = work
    const oldX = Math.max(0, this.phase - 0.96) + this.cross,
      oldZ = this.aisle
    const pin = canPlace(state) ? guide?.pin : undefined
    const guided = guide && (pin || this.trip) && (this.phase === total || paused)
    const destination = state === 'seatIdle' && !guided ? goal : undefined
    const dzGoal = destination ? destination.z + 0.88 : 0
    const crossGoal = destination ? destination.x - sideX : 0
    if (guided && guide) {
      const { desk, floor } = guide
      const home = { x: desk.x + sideX, z: desk.z - 0.88 }
      const here = { x: home.x + this.cross, z: home.z + this.aisle }
      if (!this.trip || this.trip.target !== pin) {
        const start = floor.nearest(here) ?? home
        const waypoints = paused ? [] : floor.route(start, pin ?? home, guide.people?.values())
        if (start !== here) waypoints.unshift(start)
        this.trip = { target: pin, waypoints }
      }
      this.phase = total
      const route = this.trip.waypoints
      if (paused) {
        this.cross = pin ? pin.x - home.x : 0
        this.aisle = pin ? pin.z - home.z : 0
        this.heading = 0
        this.blend = 0
        route.length = 0
      } else if (route.length) {
        const dx = route[0].x - here.x,
          dz = route[0].z - here.z
        const step = Math.min(1, (dt * (work ? 4.65 : 3.5)) / Math.max(1e-8, Math.hypot(dx, dz)))
        this.cross += dx * step
        this.aisle += dz * step
        if (step === 1) route.shift()
      }
      if (!pin && !route.length) {
        this.cross = this.aisle = 0
        this.trip = undefined
      }
    } else if (!paused) {
      if (this.cross !== 0 && (!destination || this.aisle !== dzGoal))
        this.cross = move(this.cross, 0, dt * (work ? 3.85 : 2.65))
      else if (work && this.aisle !== 0) this.aisle = move(this.aisle, 0, dt * 3.4)
      else if (work || this.phase < total) {
        // Rise and roll the chair back before stepping into the aisle.
        const rate = this.phase < 0.96 || (this.phase === 0.96 && work) ? 1.26 : work ? 2.68 : 1.9
        this.phase = move(this.phase, work ? 0 : total, dt * rate)
        if (this.phase === total) {
          this.stop = 0
          this.wait = 4 + (this.seed % 6)
          this.delay = 0
        }
      } else if (destination) {
        if (this.delay > 0 && !destination.side) this.delay -= dt
        else if (this.aisle !== dzGoal) this.aisle = move(this.aisle, dzGoal, dt * 2.44)
        else this.cross = move(this.cross, crossGoal, dt * 2.6)
      } else {
        const target = state === 'seatIdle' ? (this.stop % 2 ? (rest < 0.8 ? 1.47 : -1.13) : rest) : 0.58
        if (this.aisle !== target) this.aisle = move(this.aisle, target, dt * 1.31)
        else if (state === 'seatIdle' && (this.wait -= dt) <= 0) {
          this.stop++
          this.wait = 6 + ((this.seed + this.stop * 5) % 9)
        }
      }
    }
    const standing = ease((this.phase - 0.24) / 0.72)
    const roll = ease(this.phase / 0.39)
    const x = Math.max(0, this.phase - 0.96) + this.cross
    const dx = x - oldX,
      dz = this.aisle - oldZ
    const distance = Math.hypot(dx, dz)
    const walking = distance > 1e-5
    if (!paused) {
      const direction = walking
        ? Math.atan2(dx, dz)
        : this.phase < 0.96
          ? 0
          : guided
            ? 0
            : destination
              ? destination.face
              : state === 'seatIdle'
                ? this.stop % 2
                  ? 0.26
                  : -0.43
                : -0.21
      this.heading = turn(this.heading, direction, dt * 7.6)
      this.stride += (distance * Math.PI) / 0.63
      this.blend = move(this.blend, walking ? 1 : 0, dt * 6.5)
    }
    const moving = this.blend
    const arrived =
      this.phase === total &&
      !!destination &&
      this.aisle === dzGoal &&
      this.cross === crossGoal &&
      moving < 0.01
    return {
      guided: !!guided,
      arrived,
      side: arrived ? (destination?.side ?? 0) : 0,
      beat: arrived ? (destination?.beat ?? -1) : -1,
      greeting: arrived ? destination?.greeting : undefined,
      cafe: arrived && !!destination?.cafe,
      x: originX + x,
      z: -0.515 - 0.708 * roll + 0.343 * standing + this.aisle,
      standing,
      chair: -0.708 * roll - 0.555 * standing,
      away: clamp(this.phase / 0.96),
      yaw: Math.atan2(Math.sin(this.heading), Math.cos(this.heading)) * standing,
      walk: moving,
      stride: this.stride,
      settled: work && this.phase === 0,
      resting: !work && this.phase === total && moving < 0.01,
    }
  }
}
export type Pose = ReturnType<Commute['step']>
export function pathFor(paths: Map<string, Commute>, actor: { id: string; skin: number }) {
  if (!paths.has(actor.id)) paths.set(actor.id, new Commute(actor.skin))
  return paths.get(actor.id)!
}
