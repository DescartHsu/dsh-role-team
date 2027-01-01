import { useLayoutEffect, useRef, useState, type PointerEvent, type MouseEvent } from 'react'
import { canPlace } from './commute.js'
import type { Location } from './relay.js'
import type { Member } from './OfficeView.js'

export type Drop = { x: number; y: number; position: Location }
// Pointer and marker coordinates are fractions of the rendered room, including
// when the canvas is scaled for a high-DPI window.
export type Picker = {
  drop(x: number, y: number, id: string): Drop | undefined
  hit?(x: number, y: number): string | undefined
}

type Grab = {
  id: string
  pointer: number
  element: HTMLElement
  startX: number
  startY: number
  moving: boolean
}

export function usePlacement(
  members: Member[],
  layout: string,
  enabled: boolean,
  select: (id: string) => void,
) {
  const picker = useRef<Picker>()
  const marker = useRef<HTMLDivElement>(null)
  const grab = useRef<Grab>()
  const suppressClick = useRef(false)
  const [saved, setSaved] = useState(() => new Map<string, Location>())
  const movable = (id: string) => members.some((m) => m.id === id && canPlace(m.state))
  const reset = (id: string) =>
    setSaved((old) => {
      const next = new Map(old)
      next.delete(id)
      return next
    })
  const cancel = () => {
    const current = grab.current
    grab.current = undefined
    if (marker.current) marker.current.hidden = true
    if (current?.element.hasPointerCapture?.(current.pointer))
      current.element.releasePointerCapture(current.pointer)
  }
  useLayoutEffect(() => {
    setSaved(new Map())
    return cancel
  }, [layout])
  useLayoutEffect(() => {
    if (grab.current && (!enabled || !movable(grab.current.id))) cancel()
    if ([...saved.keys()].some((id) => !movable(id)))
      setSaved(new Map([...saved].filter(([id]) => movable(id))))
  }, [members, enabled, saved])
  useLayoutEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && grab.current) {
        event.stopImmediatePropagation()
        cancel()
      }
    }
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', escape, true)
    }
  }, [])

  function point(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height] as const
  }
  const handlers = {
    onClickCapture(e: MouseEvent<HTMLDivElement>) {
      if (suppressClick.current && e.detail > 0) {
        e.preventDefault()
        e.stopPropagation()
      }
      suppressClick.current = false
    },
    onPointerDownCapture(e: PointerEvent<HTMLDivElement>) {
      suppressClick.current = false
      if (!enabled || e.button !== 0 || e.shiftKey || grab.current || !picker.current) return
      const target = e.target as HTMLElement
      const button = target.closest<HTMLElement>('.rt-bay-seat')
      const id =
        button?.dataset.seatId ??
        (target.tagName === 'CANVAS' ? picker.current.hit?.(...point(e)) : undefined)
      if (!id || !movable(id)) return
      e.stopPropagation()
      const element = button ?? target
      grab.current = {
        id,
        element,
        pointer: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        moving: false,
      }
      element.setPointerCapture(e.pointerId)
    },
    onPointerMove(e: PointerEvent<HTMLDivElement>) {
      const g = grab.current,
        node = marker.current
      if (!g || g.pointer !== e.pointerId || !node) return
      if (!g.moving && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) < 5) return
      g.moving = true
      suppressClick.current = true
      const [x, y] = point(e)
      const inside = x >= 0 && x <= 1 && y >= 0 && y <= 1
      const drop = inside ? picker.current?.drop(x, y, g.id) : undefined
      node.hidden = !inside
      node.dataset.valid = String(!!drop)
      node.style.left = (drop?.x ?? x) * 100 + '%'
      node.style.top = (drop?.y ?? y) * 100 + '%'
    },
    onPointerUp(e: PointerEvent<HTMLDivElement>) {
      const g = grab.current
      if (!g || g.pointer !== e.pointerId) return
      cancel()
      if (!g.moving) {
        if (g.element.tagName === 'CANVAS') select(g.id)
        return
      }
      const [x, y] = point(e)
      if (!enabled || !movable(g.id) || x < 0 || x > 1 || y < 0 || y > 1) return
      const drop = picker.current?.drop(x, y, g.id)
      if (!drop) return
      setSaved((old) => new Map(old).set(g.id, drop.position))
      select(g.id)
    },
    onLostPointerCapture(e: PointerEvent<HTMLDivElement>) {
      if (e.pointerId === grab.current?.pointer) cancel()
    },
    onPointerCancel(e: PointerEvent<HTMLDivElement>) {
      if (e.pointerId === grab.current?.pointer) cancel()
    },
  }
  return { picker, marker, handlers, reset, get: (id: string) => (movable(id) ? saved.get(id) : undefined) }
}
