import { useLayoutEffect, useRef, useState, type PointerEvent, type MouseEvent } from 'react'
import { canPlace } from './commute.js'
import type { Location } from './relay.js'
import type { Member } from './OfficeView.js'

// Camera controls and floor clicks use the same movement threshold in CSS pixels.
export const dragThreshold = 5

export type Drop = { x: number; y: number; position: Location }
// Pointer and marker coordinates are fractions of the rendered room, including
// when the canvas is scaled for a high-DPI window.
export type Picker = {
  drop(x: number, y: number, id: string): Drop | undefined
  hit?(x: number, y: number): string | undefined
}

function point(e: MouseEvent<HTMLDivElement>) {
  const rect = e.currentTarget.getBoundingClientRect()
  return [(e.clientX - rect.left) / rect.width, (e.clientY - rect.top) / rect.height] as const
}

export function usePlacement(
  members: Member[],
  layout: string,
  enabled: boolean,
  selected: string,
  select: (id: string) => void,
  readOnly = false,
) {
  const picker = useRef<Picker>()
  const marker = useRef<HTMLDivElement>(null)
  const press = useRef<{ x: number; y: number; moved: boolean }>()
  const [saved, setSaved] = useState(() => new Map<string, Location>())
  // The workbench always selects a member. Only an explicit click in the room
  // should make the next floor click issue a movement command.
  const [pending, setPending] = useState<string>()
  const movable = (id: string) => members.some((m) => m.id === id && canPlace(m.state))
  const hide = () => {
    if (marker.current) marker.current.hidden = true
  }
  const cancel = () => {
    hide()
    setPending(undefined)
  }
  const choose = (id: string) => {
    hide()
    select(id)
    setPending(enabled && movable(id) && pending !== id ? id : undefined)
  }
  const reset = (id: string) => {
    cancel()
    setSaved((old) => {
      const next = new Map(old)
      next.delete(id)
      return next
    })
  }
  useLayoutEffect(() => {
    cancel()
    setSaved(new Map())
  }, [layout])
  useLayoutEffect(() => {
    if (pending && (!enabled || pending !== selected || !movable(pending))) cancel()
    if ([...saved.keys()].some((id) => !movable(id)))
      setSaved(new Map([...saved].filter(([id]) => movable(id))))
  }, [members, enabled, saved, selected, pending])
  useLayoutEffect(() => {
    if (!pending) return
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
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
  }, [pending])

  function handlePoint(e: MouseEvent<HTMLDivElement>, commit: boolean) {
    const node = marker.current
    if ((!enabled && !readOnly) || !node || !picker.current || (e.target as HTMLElement).tagName !== 'CANVAS') return hide()
    const [x, y] = point(e)
    if (!(x >= 0 && x <= 1 && y >= 0 && y <= 1)) return hide()
    const hit = picker.current.hit?.(x, y)
    if (hit) {
      if (commit) choose(hit)
      return hide()
    }
    if (!enabled || !pending) return
    const drop = picker.current.drop(x, y, pending)
    if (commit && drop) {
      setSaved((old) => new Map(old).set(pending, drop.position))
      cancel()
      return
    }
    node.hidden = false
    node.dataset.valid = String(!!drop)
    node.style.left = (drop?.x ?? x) * 100 + '%'
    node.style.top = (drop?.y ?? y) * 100 + '%'
  }
  // The 3D camera owns pointer capture. Browsers can dispatch click on the
  // canvas after a pan, rotation or pinch, even when the pointer returns home.
  const handlers = {
    onPointerDownCapture(e: PointerEvent<HTMLDivElement>) {
      if (!(e.target as Element).closest('canvas, .rt-bay-seat')) {
        press.current = undefined
        return
      }
      press.current = {
        x: e.clientX,
        y: e.clientY,
        moved: e.isPrimary === false || e.button !== 0 || e.shiftKey,
      }
    },
    onPointerMoveCapture(e: PointerEvent<HTMLDivElement>) {
      const start = press.current
      if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) >= dragThreshold) start.moved = true
      if (!pending) return
      if (e.buttons || e.shiftKey) return hide()
      handlePoint(e, false)
    },
    onPointerCancel() {
      press.current = undefined
      hide()
    },
    onPointerLeave: hide,
    onWheelCapture: hide,
    onClickCapture(e: MouseEvent<HTMLDivElement>) {
      const start = press.current
      press.current = undefined
      if (
        e.detail > 0 &&
        start &&
        (start.moved || Math.hypot(e.clientX - start.x, e.clientY - start.y) >= dragThreshold)
      ) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (e.button === 0 && !e.shiftKey) handlePoint(e, true)
    },
  }
  return {
    picker,
    marker,
    handlers,
    reset,
    choose,
    pending,
    cancel,
    get: (id: string) => (movable(id) ? saved.get(id) : undefined),
  }
}
