import * as T from 'three'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { studio } from './studio.js'
import { portraitLens } from './portraitLens.js'
import type { View } from './scene.js'

export function Diorama({
  view,
  width,
  height,
  paused,
  close,
  labels,
  onError,
}: {
  view: View
  width: number
  height: number
  paused: boolean
  close: boolean
  labels: React.RefObject<HTMLDivElement>
  onError(): void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const current = useRef({ view, width, height, paused })
  const repaint = useRef<() => void>()
  const [reset, setReset] = useState(0)
  const portrait = width / height < 1.12
  const signature = JSON.stringify([
    view.room,
    view.night,
    portrait,
    view.actors.map((a) => [a.id, a.skin, a.cast, a.lead, a.figure]),
  ])
  useLayoutEffect(() => {
    current.current = { view, width, height, paused }
  })
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    let gl: T.WebGLRenderer
    try {
      const context = canvas.getContext('webgl2', { antialias: true, alpha: true })
      if (!context) return onError()
      gl = new T.WebGLRenderer({ canvas, context, antialias: true, alpha: true })
    } catch {
      onError()
      return
    }
    gl.shadowMap.enabled = true
    gl.shadowMap.type = T.PCFSoftShadowMap
    gl.shadowMap.autoUpdate = false
    gl.shadowMap.needsUpdate = true
    const scene = new T.Scene()
    const camera = new T.PerspectiveCamera(26, 1, 0.1, 115)
    const floor = studio(scene, current.current.view, portrait)
    const lens = close ? portraitLens(scene, floor.room, floor.stations) : undefined
    let azimuth = close ? -0.22 : portrait ? 0.054 : 0.199,
      elevation = close ? 0.134 : portrait ? 0.786 : 0.704,
      zoom = 1
    const pointers = new Map<number, { x: number; y: number }>()
    let last = performance.now(),
      elapsed = 0,
      frame = 0,
      pw = 0,
      ph = 0
    const project = () => {
      const { view, width, height } = current.current
      if (width !== pw || height !== ph) {
        const target = window.devicePixelRatio || 1
        gl.setPixelRatio(Math.min(Math.max(1.5, target), 2, Math.sqrt(2750000 / (width * height))))
        gl.setSize(width, height, false)
        pw = width
        ph = height
      }
      const sa = Math.abs(Math.sin(azimuth)),
        ca = Math.abs(Math.cos(azimuth))
      const aspect = width / height
      const span = (floor.w * ca + floor.d * sa + 1.27) / aspect
      const tall = (floor.d * ca + floor.w * sa) * Math.sin(elevation) + 4.49 * Math.cos(elevation) + 1.39
      const focus = close && floor.anchors.get(view.selected)
      const frameSpan = (focus ? Math.max(2.89, 2.53 / aspect) : Math.max(span, tall)) / zoom
      camera.aspect = aspect
      camera.fov = focus ? 27 : 14
      const dist = (0.5 * frameSpan) / Math.tan((camera.fov * Math.PI) / 360)
      const target = focus ? new T.Vector3(focus.x - 0.194, 1.977, focus.z - 1.499) : new T.Vector3(0, 1.49, 0)
      camera.position
        .set(
          Math.sin(azimuth) * Math.cos(elevation),
          Math.sin(elevation),
          Math.cos(azimuth) * Math.cos(elevation),
        )
        .multiplyScalar(dist)
        .add(target)
      camera.lookAt(target)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      floor.update(view, elapsed, close)
      if (lens && focus)
        lens.render(
          gl,
          camera,
          view.actors.findIndex((a) => a.id === view.selected),
          width,
          height,
        )
      else gl.render(scene, camera)
      const nodes = labels.current?.children
      if (nodes)
        view.actors.forEach((a, i) => {
          const point = floor.anchors.get(a.id)?.clone().project(camera)
          const button = nodes[i] as HTMLElement | undefined
          if (!button || !point) return
          button.hidden = close && a.id !== view.selected
          button.style.left = close ? '50%' : (point.x + 1) * 50 + '%'
          button.style.top = close
            ? '94%'
            : (1 - point.y) * height * 0.5 -
              (i < view.actors.length - (portrait ? 2 : 3) ? Math.max(8, height * 0.053) : 0) +
              'px'
          button.style.width = Math.min(170, (2.87 * height) / frameSpan) + 'px'
          button.style.height = close ? '32px' : Math.min(166, (2.92 * height) / frameSpan) + 'px'
        })
    }
    const step = (now: number) => {
      if (!current.current.paused && now - last >= 48) {
        elapsed += Math.min(0.15, (now - last) / 1000)
        last = now
        project()
      }
      if (!current.current.paused && !document.hidden) frame = requestAnimationFrame(step)
    }
    const sync = () => {
      cancelAnimationFrame(frame)
      if (document.hidden) return
      last = performance.now()
      project()
      if (!current.current.paused) frame = requestAnimationFrame(step)
    }
    const start = (e: PointerEvent) => {
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      canvas.setPointerCapture(e.pointerId)
    }
    const end = (e: PointerEvent) => {
      pointers.delete(e.pointerId)
    }
    const move = (e: PointerEvent) => {
      const drag = pointers.get(e.pointerId)
      if (!drag) return
      const other = Array.from(pointers.values()).find((p) => p !== drag)
      if (other) {
        const span = Math.max(1, Math.hypot(drag.x - other.x, drag.y - other.y))
        zoom = T.MathUtils.clamp((zoom * Math.hypot(e.clientX - other.x, e.clientY - other.y)) / span, 0.7, 1.75)
      } else {
        azimuth = T.MathUtils.clamp(
          azimuth - (e.clientX - drag.x) * 0.009,
          close ? -1.57 : -1.1,
          close ? 1.57 : 1.1,
        )
        elevation = T.MathUtils.clamp(elevation + (e.clientY - drag.y) * 0.006, close ? 0.029 : 0.34, 1.13)
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      project()
    }
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return
      e.preventDefault()
      zoom = T.MathUtils.clamp(zoom * Math.exp(-e.deltaY * 0.001), 0.7, 1.75)
      project()
    }
    const lost = (e: Event) => {
      e.preventDefault()
      onError()
    }
    canvas.addEventListener('pointerdown', start)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('lostpointercapture', end)
    canvas.addEventListener('wheel', wheel, { passive: false })
    canvas.addEventListener('webglcontextlost', lost)
    document.addEventListener('visibilitychange', sync)
    repaint.current = sync
    sync()
    return () => {
      cancelAnimationFrame(frame)
      repaint.current = undefined
      canvas.removeEventListener('pointerdown', start)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('lostpointercapture', end)
      canvas.removeEventListener('wheel', wheel)
      canvas.removeEventListener('webglcontextlost', lost)
      document.removeEventListener('visibilitychange', sync)
      if (labels.current) for (const b of Array.from(labels.current.children)) (b as HTMLElement).hidden = false
      lens?.dispose()
      floor.dispose()
      gl.dispose()
    }
  }, [signature, reset, close])
  useEffect(() => repaint.current?.(), [view, width, height, paused])
  return <canvas ref={ref} aria-hidden="true" onDoubleClick={() => setReset((r) => r + 1)} />
}
