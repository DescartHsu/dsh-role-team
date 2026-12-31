import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Plan, Position } from './layout.js'
import { height, width } from './layout.js'

type Point = { x: number; y: number }
type Camera = Point & { scale: number }
const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x))
const midpoint = (a: Point, b: Point) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 })
const distance = (a: Point, b: Point) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y))

export function useCamera(plan: Plan, selected: string) {
  const panel = useRef<HTMLDivElement>(null)
  const [{ w, h }, setSize] = useState({ w: 900, h: 540 })
  const [manual, setManual] = useState<Camera>()
  const fit = Math.min(1.15, w / plan.w, h / plan.h)
  const center = (scale: number) => ({ scale, x: (w - plan.w * scale) / 2, y: (h - plan.h * scale) / 2 })
  const initial = () => {
    const pos = plan.positions.get(selected)
    if (fit >= 0.62 || !pos) return center(fit)
    const scale = 0.85
    const axis = (size: number, total: number, at: number) =>
      size >= total * scale ? (size - total * scale) / 2 : clamp(size / 2 - at * scale, size - total * scale, 0)
    return { scale, x: axis(w, plan.w, pos.x), y: axis(h, plan.h, pos.y + height / 2) }
  }
  const camera = manual ?? initial()
  const state = useRef(camera)
  const pointers = useRef(new Map<number, Point>())
  const dragging = useRef(false)
  const origin = useRef<Point>()
  const sizeKey = plan.w + '/' + plan.h + '/' + w + '/' + h
  const last = useRef({ sizeKey, selected })
  function change(next: Camera) {
    const { scale } = next
    const edgeX = Math.min(w * 0.48, plan.w * scale * 0.5),
      edgeY = Math.min(h * 0.48, plan.h * scale * 0.5)
    const value = {
      x: clamp(next.x, edgeX - plan.w * scale, w - edgeX),
      y: clamp(next.y, edgeY - plan.h * scale, h - edgeY),
      scale,
    }
    state.current = value
    setManual(value)
  }
  function locate(pos: Position, scale = Math.max(0.96, state.current.scale)) {
    change({ scale, x: w / 2 - pos.x * scale, y: h / 2 - (pos.y + height / 2) * scale })
  }
  function zoom(factor: number, at: Point = { x: w / 2, y: h / 2 }, to: Point = at) {
    const c = state.current
    const scale = clamp(c.scale * factor, Math.min(0.25, fit), 2)
    change({ scale, x: to.x - ((at.x - c.x) * scale) / c.scale, y: to.y - ((at.y - c.y) * scale) / c.scale })
  }
  useLayoutEffect(() => {
    const el = panel.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([{ contentRect: r }]) => {
      if (r.width && r.height) setSize({ w: r.width, h: r.height })
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    state.current = camera
    const previous = last.current
    last.current = { sizeKey, selected }
    const pos = plan.positions.get(selected)
    if (previous.sizeKey !== sizeKey) {
      setManual(undefined)
    } else if (pos && selected !== previous.selected) {
      const x = pos.x * camera.scale + camera.x,
        y = pos.y * camera.scale + camera.y
      if (
        camera.scale < 0.6 ||
        x < (width * camera.scale) / 2 ||
        x > w - (width * camera.scale) / 2 ||
        y < 0 ||
        y + height * camera.scale > h
      )
        locate(pos)
    }
  })
  const wheel = useRef(zoom)
  useLayoutEffect(() => {
    wheel.current = zoom
  })
  useEffect(() => {
    const el = panel.current
    if (!el) return
    const scroll = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return
      e.preventDefault()
      const rect = el.getBoundingClientRect()
      wheel.current(Math.exp(-clamp(e.deltaY * (e.deltaMode === 1 ? 16 : 1), -300, 300) * 0.0018), {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      })
    }
    el.addEventListener('wheel', scroll, { passive: false })
    return () => el.removeEventListener('wheel', scroll)
  }, [])
  function point(e: React.PointerEvent<HTMLDivElement>) {
    const box = e.currentTarget.getBoundingClientRect()
    return { x: e.clientX - box.left, y: e.clientY - box.top }
  }
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
  }
  return {
    panel,
    scale: camera.scale,
    transform: `translate(${camera.x}px,${camera.y}px) scale(${camera.scale})`,
    zoom,
    locate,
    fit: () => change(center(fit)),
    events: {
      onPointerDown(e: React.PointerEvent<HTMLDivElement>) {
        if (e.button !== 0) return
        if (!pointers.current.size) {
          dragging.current = false
          origin.current = point(e)
        }
        pointers.current.set(e.pointerId, point(e))
        const handle = (e.target as Element).closest('button') ?? e.currentTarget
        handle.setPointerCapture?.(e.pointerId)
      },
      onPointerMove(e: React.PointerEvent<HTMLDivElement>) {
        const prev = pointers.current.get(e.pointerId)
        if (!prev) return
        const next = point(e)
        const other = Array.from(pointers.current.values()).find((p) => p !== prev)
        if (!dragging.current && !other && origin.current && distance(origin.current, next) < 5) return
        dragging.current = true
        if (other)
          zoom(distance(other, next) / distance(other, prev), midpoint(other, prev), midpoint(other, next))
        else zoom(1, prev, next)
        pointers.current.set(e.pointerId, next)
      },
      onPointerUp: end,
      onPointerCancel: end,
      onLostPointerCapture: end,
      onClickCapture(e: React.MouseEvent) {
        if (e.detail && dragging.current) {
          e.stopPropagation()
          e.preventDefault()
        }
      },
      onDoubleClick(e: React.MouseEvent) {
        if (!(e.target as Element).closest('button')) change(center(fit))
      },
    },
  }
}
