import { Commute, pathFor, sideX } from './commute.js'
import { Walkways } from './walkways.js'
import { layout } from './layout.js'
import { Pixels, paintRoom, ink, cream, mint, type Point } from './room.js'
import { station, type Actor } from './sprites.js'
import type { OfficeLook } from '../../../shared/index.js'

export type Link = { from: string; to: string }
export type View = {
  actors: Actor[]
  links: Link[]
  selected: string
  night: boolean
  room: OfficeLook['room']
}
export { capacity } from './layout.js'
export function plan(width: number, height: number, count: number) {
  const portrait = width / Math.max(1, height) < 1.23
  const { columns, rows, desks: stations } = layout(count, portrait)
  const h = 88 + 96 * rows
  const w =
    2 * Math.round(Math.max(170 * columns, Math.min(210 * columns, (width * h) / Math.max(1, height))) / 2)
  const desks = stations.map(({ column, row }) => ({
    x: Math.round(((column + 0.5) * w) / columns),
    y: 150 + row * 96,
  }))
  // Standing sprite feet in the same walking units as the 3D movement logic.
  const places = desks.map(({ x, y }) => ({ x: (x - 8) / 20 + 0.27, z: (y - 19) / 13 + 0.515 }))
  const floor = new Walkways(
    { left: 19 / 20, right: (w - 19) / 20, back: 82 / 13, front: (h - 7) / 13 },
    desks.map(({ x, y }) => ({
      left: (x - 56) / 20,
      right: (x + 56) / 20,
      back: (y - 52) / 13,
      front: (y + 17) / 13,
    })),
  )
  const drop = (x: number, y: number, id: string, actors: Actor[]) => {
    const occupied = actors.flatMap((a, i) =>
      a.id === id ? [] : [a.pin ?? { x: places[i].x + sideX, z: places[i].z }],
    )
    const position = floor.nearest({ x: (x * w) / 20, z: (y * h) / 13 }, occupied)
    if (position) return { x: (position.x * 20) / w, y: (position.z * 13) / h, position }
  }
  return { w, h, desks, places, floor, drop }
}
export type Plan = ReturnType<typeof plan>

function delivery(p: Pixels, a: Point, b: Point, t: number) {
  const curve = (u: number) => ({
    x: a.x + (b.x - a.x) * u + (a.x === b.x ? 65 : 0) * Math.sin(Math.PI * u),
    y: a.y - 31 + (b.y - a.y) * u - (a.y === b.y ? 49 : 12) * Math.sin(Math.PI * u),
  })
  for (let i = 1; i < 34; i++) {
    const { x, y } = curve(i / 34)
    p.box(x, y, 2, 2, '#475361a6')
    p.box(x, y, 2, 1, cream)
  }
  const { x, y } = curve((t * 0.27) % 1)
  p.at(x, y, () => {
    p.round(-7, -5, 15, 11, ink, 1)
    p.box(-5, -3, 11, 7, '#ffe193')
    for (let i = 0; i < 5; i++) {
      p.box(-5 + i, -3 + i, 2, 1, '#ad5e40')
      p.box(4 - i, -3 + i, 2, 1, '#ad5e40')
    }
    p.box(-1, 0, 3, 3, '#e9534e')
    p.box(-4, 5, 9, 1, '#784941')
  })
}

// This resident cat is ambient scenery. It never changes any team's status.
function cat(p: Pixels, x: number, y: number, t: number, left: boolean) {
  const b = p.box.bind(p)
  const fur = '#f29a46'
  p.ellipse(x, y, 14, 2, '#42294761')
  p.at(
    x,
    y,
    () => {
      const step = Math.floor(t * 7) % 4
      for (const dx of [-8, -4, 2, 6]) {
        const lift = dx % 3 === 0 || dx === -4 ? step % 2 : 1 - (step % 2)
        b(dx, -5, 3, 6 - lift, ink)
        b(dx + 1, -4, 1, 4 - lift, cream)
      }
      for (let i = 0; i < 9; i++) {
        const dy = Math.round(Math.sin(t * 4 + i * 0.2) * 2)
        b(-8 - i, -9 - i + dy, 5, 5, ink)
        b(-7 - i, -8 - i + dy, 3, 3, i > 5 ? cream : fur)
      }
      p.round(-10, -12, 19, 10, ink, 2)
      p.round(-9, -11, 17, 8, fur, 2)
      b(-6, -5, 10, 2, cream)
      b(-6, -11, 2, 4, oakShade)
      b(-2, -11, 2, 3, oakShade)
      p.at(7, -11 + (step % 2), () => {
        p.round(-7, -6, 15, 13, ink)
        b(-6, -8, 4, 4, ink)
        b(4, -8, 4, 5, ink)
        p.round(-6, -5, 13, 11, fur)
        b(0, -1, 1, 2, ink)
        b(5, -1, 1, 2, ink)
        b(1, 2, 5, 3, cream)
        b(3, 2, 1, 1, ink)
        b(-6, 6, 10, 1, mint)
      })
    },
    left,
  )
}
const oakShade = '#b9583c'

function frame(
  p: Pixels,
  room: HTMLCanvasElement,
  grid: Plan,
  view: View,
  time: number,
  paths: Map<string, Commute>,
  dt: number,
  paused: boolean,
  labels?: HTMLCollection,
) {
  p.ctx.drawImage(room, 0, 0)
  const { w, desks, h } = grid
  // A moving gull and reflected light stay in the central pane.
  const span = (w - 124) / 4
  for (let i = 0; i < 3; i++) {
    const x = w / 2 - span / 2 + 9 + ((time * 6 + i * 9) % (span - 19))
    const y = 29 + Math.round(Math.sin(time + i) * 2) + i * 4
    if (!view.night && view.room !== 'orbit') {
      p.box(x, y, 3, 1, cream)
      const dy = Math.round(Math.sin(time * 5 + i))
      p.box(x - 2, y + dy, 2, 1, cream)
      p.box(x + 3, y + dy, 2, 1, cream)
    }
    if (view.room === 'harbor') p.box(x, 60 + i * 2, 5, 1, '#dcfbfcab')
  }
  const positions = new Map<string, Point>()
  const moving: Array<() => void> = []
  desks.forEach((pos, i) => {
    const a = view.actors[i]
    const desk = grid.places[i]
    const pose = pathFor(paths, a).step(a.state, dt, paused, undefined, {
      floor: grid.floor,
      desk,
      pin: a.pin,
    })
    const point = pose.standing === 1 ? { x: (desk.x + pose.x) * 20, y: (desk.z + pose.z) * 13 } : pos
    positions.set(a.id, point)
    p.at(pos.x, pos.y, () => {
      const draw = station(p, a, time, a.id === view.selected, view.night, pose)
      if (pose.guided) moving.push(() => p.at(pos.x, pos.y, draw))
    })
    const label = labels?.[i] as HTMLElement | undefined
    if (label) {
      label.style.left = (100 * Math.min(w - 34, Math.max(34, point.x))) / w + '%'
      label.style.top = (100 * Math.min(h, point.y + 23)) / h + '%'
      label.style.width = (100 * (pose.standing === 1 ? 83 : 139)) / w + '%'
    }
  })
  for (const actor of view.actors) {
    const spot = actor.pin
    const feet = positions.get(actor.id)!
    if (!spot || Math.hypot(feet.x - spot.x * 20, feet.y - spot.z * 13) < 12) continue
    p.at(spot.x * 20, spot.z * 13, () => {
      p.ellipse(0, 0, 14, 5, ink)
      p.ellipse(0, 0, 13, 4, mint)
      p.ellipse(0, 0, 10, 2, '#19564c')
    })
  }
  moving.forEach((draw) => draw())
  const u = (time / 24 + 0.32) % 2
  cat(p, 22 + (w - 44) * (u <= 1 ? u : 2 - u), h - 2, time, u > 1)
  for (const [i, link] of view.links.entries()) {
    const a = positions.get(link.from),
      b = positions.get(link.to)
    if (a && b && a !== b) delivery(p, a, b, time + i * 1.3)
  }
}

// Keep frames off the React update path. Pause when hidden and repaint on
// state changes even with motion disabled. One room bitmap per mounted office.
export function renderer(
  canvas: HTMLCanvasElement,
  grid: Plan,
  night: boolean,
  style: OfficeLook['room'],
  labels?: { readonly current: HTMLDivElement | null },
) {
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const room = document.createElement('canvas')
  room.width = canvas.width = grid.w
  room.height = canvas.height = grid.h
  const bg = room.getContext('2d')
  if (!bg) return
  paintRoom(new Pixels(bg), grid.w, grid.h, night, style)
  const p = new Pixels(ctx)
  let last = 0
  const paths = new Map<string, Commute>()
  return (view: View, t: number, paused: boolean) => {
    frame(p, room, grid, view, t, paths, t - last, paused, labels?.current?.children)
    last = t
  }
}
