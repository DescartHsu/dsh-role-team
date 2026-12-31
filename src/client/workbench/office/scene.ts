import { Commute, pathFor } from './commute.js'
import { Pixels, paintRoom, ink, cream, mint, type Point } from './room.js'
import { station, lounge, type Actor } from './sprites.js'
import type { OfficeLook } from '../../../shared/index.js'

export type Link = { from: string; to: string }
export type View = { actors: Actor[]; links: Link[]; selected: string; night: boolean; room: OfficeLook['room'] }
export const capacity = 6
export function plan(width: number, height: number, count: number) {
  const portrait = width / Math.max(1, height) < 1.23
  const columns = portrait ? 2 : 3
  const h = portrait ? 376 : 280
  const w =
    2 * Math.round(Math.max(160 * columns, Math.min(202 * columns, (width * h) / Math.max(1, height))) / 2)
  const desks = Array.from({ length: capacity }, (_, i) => {
    const column = i % columns
    const leadFirst = !portrait && (count === 1 || count > 2) && i < 2
    const col = leadFirst ? 1 - column : column
    return { x: Math.round(((col + 0.5) * w) / columns), y: 150 + Math.floor(i / columns) * 96 }
  })
  return { w, h, desks }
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
  desks.forEach((pos, i) => {
    const a = view.actors[i]
    if (a) positions.set(a.id, pos)
    p.at(pos.x, pos.y, () =>
      a
        ? station(p, a, time, a.id === view.selected, view.night, pathFor(paths, a).step(a.state, dt, paused))
        : lounge(p, i),
    )
  })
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
export function renderer(canvas: HTMLCanvasElement, grid: Plan, night: boolean, style: OfficeLook['room']) {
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
    frame(p, room, grid, view, t, paths, t - last, paused)
    last = t
  }
}
