import { useEffect, useRef, useState, type MouseEvent, type PointerEvent as ReactPointerEvent } from 'react'

type Move = (id: string, destination: string, targetId?: string) => void

/** Arm only after a stationary press. Ordinary swipes keep native scrolling. */
export function useRoleDrag(move?: Move) {
  const [dragging, setDragging] = useState('')
  const badge = useRef<HTMLDivElement>(null)
  const cancel = useRef<() => void>(undefined)
  const suppressClick = useRef(false)
  useEffect(() => () => cancel.current?.(), [!!move])

  function start(event: ReactPointerEvent<HTMLElement>) {
    cancel.current?.()
    suppressClick.current = false
    const list = event.currentTarget
    const button = (event.target as Element).closest<HTMLElement>('[data-rt-role]')
    const id = button?.dataset.rtRole
    if (!move || !button || !id || event.button !== 0 || event.isPrimary === false) return
    const source = button.parentElement!
    const { pointerId, pointerType, clientX, clientY } = event
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    let active = false, x = clientX, y = clientY, frame = 0
    let over: HTMLElement | null = null
    const horizontal = getComputedStyle(list).display === 'flex'

    function highlight() {
      const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-rt-group]')
      const next = hit && hit !== source && list.contains(hit) ? hit : null
      if (next === over) return
      over?.removeAttribute('data-drop')
      over = next
      if (!over) return
      const after = source.dataset.rtGroup === over.dataset.rtGroup &&
        (source.compareDocumentPosition(over) & Node.DOCUMENT_POSITION_FOLLOWING)
      over.dataset.drop = over.matches('button') ? 'group' : after ? 'after' : 'before'
    }

    function position() {
      if (!active) return
      const bounds = list.getBoundingClientRect()
      const chip = badge.current
      if (chip) chip.style.transform = `translate(${Math.max(0, Math.min(x + 10, innerWidth - chip.offsetWidth))}px, ${Math.max(0, y - 44)}px)`
      // Holding still near an edge must never scroll a different role under the pointer.
      if (Math.hypot(x - clientX, y - clientY) <= 4 && !over) return
      highlight()
      if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) return
      const start = horizontal ? x - bounds.left : y - bounds.top
      const end = horizontal ? bounds.right - x : bounds.bottom - y
      const delta = start < 28 ? -6 : end < 28 ? 6 : 0
      const axis = horizontal ? 'scrollLeft' : 'scrollTop'
      const before = list[axis]
      if (delta) list[axis] += delta
      if (list[axis] !== before) frame = requestAnimationFrame(position)
    }

    function stop() {
      controller.abort()
      clearTimeout(timer)
      if (frame) cancelAnimationFrame(frame)
      over?.removeAttribute('data-drop')
      cancel.current = undefined
      if (active) setDragging('')
    }
    cancel.current = stop
    const timer = window.setTimeout(() => {
      if (!button.isConnected) return stop()
      active = suppressClick.current = true
      setDragging(id)
      position()
    }, 400)
    window.addEventListener('pointermove', e => {
      if (e.pointerId !== pointerId) return
      x = e.clientX
      y = e.clientY
      if (!active) {
        if (Math.hypot(x - clientX, y - clientY) > 8) stop()
        return
      }
      if (frame) cancelAnimationFrame(frame)
      position()
    }, options)
    window.addEventListener('pointerup', e => {
      if (e.pointerId !== pointerId) return
      if (active) {
        x = e.clientX
        y = e.clientY
        highlight()
      }
      stop()
      if (active && over && button.isConnected) {
        move(id, over.dataset.rtGroup!, over.querySelector<HTMLElement>('[data-rt-role]')?.dataset.rtRole)
      }
    }, options)
    window.addEventListener('touchmove', e => {
      if (active && e.cancelable) e.preventDefault()
    }, { ...options, passive: false })
    window.addEventListener('pointercancel', stop, options)
    // Focus moves from the previous button into the pressed one on pointerdown.
    // Only leaving the window should cancel the gesture.
    window.addEventListener('blur', stop, { signal: controller.signal })
    window.addEventListener('keydown', e => { if (e.key === 'Escape') stop() }, options)
    window.addEventListener('contextmenu', e => {
      if (active || pointerType === 'touch') e.preventDefault()
    }, options)
  }

  return {
    dragging, badge,
    handlers: {
      onPointerDownCapture: start,
      onClickCapture(event: MouseEvent) {
        // A completed press can synthesize a click on the source or the destination.
        if (suppressClick.current && event.detail !== 0) {
          event.stopPropagation()
          event.preventDefault()
        }
        suppressClick.current = false
      },
    },
  }
}
