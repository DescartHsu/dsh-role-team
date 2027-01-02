import * as T from 'three'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Commute } from './commute.js'
import { gallery } from './commons.js'
import { Relay } from './relay.js'
import { separateLabels } from './layout.js'
import { wing, deck, type Zone } from './rooms.js'
import { studio } from './studio.js'
import { portraitLens } from './portraitLens.js'
import type { View } from './scene.js'
import { dragThreshold, type Picker } from './placement.js'

export function Diorama({
  view,
  width,
  height,
  paused,
  close,
  labels,
  picker,
  zone,
  pan,
  onError,
  onModelFailures,
}: {
  view: View
  width: number
  height: number
  paused: boolean
  close: boolean
  zone: Zone
  pan: boolean
  labels: React.RefObject<HTMLDivElement>
  picker: React.MutableRefObject<Picker | undefined>
  onError(): void
  onModelFailures(ids: string[]): void
}) {
  const clock = useRef(0)
  const relay = useRef(new Relay())
  const paths = useRef(new Map<string, Commute>())
  const ref = useRef<HTMLCanvasElement>(null)
  const current = useRef({ view, width, height, paused, zone, pan })
  const repaint = useRef<() => void>()
  const [reset, setReset] = useState(0)
  const portrait = width / height < 1.12
  const layout = JSON.stringify([portrait, view.actors.map((a) => a.id)])
  useEffect(() => {
    paths.current.clear()
    relay.current = new Relay()
  }, [layout])
  const signature = JSON.stringify([
    view.room,
    view.night,
    portrait,
    view.actors.map((a) => [a.id, a.skin, a.cast, a.lead, a.figure, a.mesh?.revision]),
  ])
  useLayoutEffect(() => {
    current.current = { view, width, height, paused, zone, pan }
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
    const camera = new T.PerspectiveCamera(26, 1, 0.1, 500)
    const failures: string[] = []
    onModelFailures([])
    const floor = studio(
      scene,
      current.current.view,
      portrait,
      paths.current,
      relay.current,
      () => {
        gl.shadowMap.needsUpdate = true
        repaint.current?.()
      },
      (id) => {
        failures.push(id)
        onModelFailures([...failures])
      },
      close,
    )
    const lens = close ? portraitLens(scene, floor.room, floor.stations) : undefined
    let azimuth = close ? -0.22 : portrait ? 0.04 : 0.091,
      elevation = close ? 0.134 : portrait ? 0.786 : 0.704,
      zoom = 1
    const pointers = new Map<number, { x: number; y: number; dragging?: boolean }>()
    let last = performance.now(),
      elapsed = clock.current,
      frame = 0,
      pw = 0,
      ph = 0
    let previous = elapsed,
      shadowTime = 0,
      unit = 1
    const offset = new T.Vector3()
    let lastZone: Zone | undefined
    const project = () => {
      const { zone } = current.current
      if (lastZone !== zone && !close) {
        zoom = 1
        offset.set(0, 0, 0)
        azimuth =
          zone === 'cafe'
            ? -0.22
            : zone === 'meeting'
              ? 0.22
              : zone === 'terrace'
                ? 0.35
                : zone === 'library'
                  ? -0.16
                  : zone === 'forum'
                    ? 0.18
                    : portrait
                      ? 0.03
                      : 0.065
        const crowded = current.current.view.actors.length > 6
        const overview = portrait ? 0.894 : crowded ? 0.674 : 0.514
        elevation =
          zone === 'terrace'
            ? 0.456
            : zone === 'overview'
              ? overview
              : zone === 'desks' && crowded
                ? 0.754
                : 0.617
        lastZone = zone
      }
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
      const side = zone === 'cafe' || zone === 'meeting'
      const patio = zone === 'terrace'
      const back = zone === 'library' || zone === 'garden' || zone === 'forum'
      const regionW = back
        ? floor.w / 3
        : side
          ? wing + 1.29
          : zone === 'desks'
            ? floor.span
            : patio
              ? Math.min(floor.w, Math.max(8, aspect * 8))
              : floor.w
      const regionD = back
        ? gallery
        : side
          ? Math.min(floor.d, 10.5)
          : patio
            ? deck
            : zone === 'desks'
              ? floor.d
              : floor.depth
      const span = ((regionW * ca + regionD * sa) * (zone === 'overview' ? 1.116 : 1) + 1.27) / aspect
      const tall =
        (regionD * ca + regionW * sa) * Math.sin(elevation) +
        (side || patio || back ? 3.34 : 4.49) * Math.cos(elevation) +
        (zone === 'overview' ? 2.15 + Math.max(0, floor.depth - 34) * 0.087 : 1.39)
      const cx = side
        ? ((zone === 'cafe' ? -1 : 1) * (floor.span + wing)) / 2
        : back
          ? (floor.w / 3) * (zone === 'library' ? -1 : zone === 'forum' ? 1 : 0)
          : patio
            ? floor.w * 0.315
            : 0
      const cz = patio
        ? (floor.d + deck) / 2
        : zone === 'overview'
          ? (deck - gallery) / 2 + floor.depth * 0.037
          : back
            ? -(floor.d + gallery) / 2
            : side
              ? -floor.d / 2 + 5.92
              : 0
      offset.x = T.MathUtils.clamp(offset.x, -floor.w / 2 - cx, floor.w / 2 - cx)
      offset.z = T.MathUtils.clamp(offset.z, -floor.d / 2 - gallery - cz, floor.d / 2 + deck - cz)
      const center = new T.Vector3(cx, 1.49, cz).add(offset)
      floor.update(view, elapsed, close, elapsed - previous, current.current.paused)
      previous = elapsed
      clock.current = elapsed
      if (elapsed - shadowTime > 0.22 || current.current.paused) {
        gl.shadowMap.needsUpdate = true
        shadowTime = elapsed
      }
      const focus = close && floor.anchors.get(view.selected)
      const standing = floor.poses.get(view.selected)?.standing || 0
      const pair = floor.relay.pair
      const duo =
        focus && pair && pair.elapsed >= 0 && (pair.left === view.selected || pair.right === view.selected)
          ? pair
          : undefined
      const partner = duo
        ? view.actors.findIndex((a) => a.id === (duo.left === view.selected ? duo.right : duo.left))
        : -1
      const frameSpan =
        (duo
          ? Math.max(4.79, 4.62 / aspect)
          : focus
            ? Math.max(2.89 + 1.19 * standing, 2.53 / aspect)
            : Math.max(span, tall)) / zoom
      unit = frameSpan / height
      camera.aspect = aspect
      camera.fov = focus ? 27 : 14
      const dist = (0.5 * frameSpan) / Math.tan((camera.fov * Math.PI) / 360)
      // On narrow windows the camera can be hundreds of units away.
      camera.far = Math.max(500, dist + floor.w + floor.depth)
      camera.near = Math.max(0.1, dist - floor.w - floor.depth)
      const target = duo
        ? new T.Vector3(duo.center.x, 1.88, duo.center.z)
        : focus
          ? new T.Vector3(focus.x + 0.076, focus.y + 1.197 - standing * 0.43, focus.z + 0.361)
          : center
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
      if (lens && focus)
        lens.render(
          gl,
          camera,
          view.actors.findIndex((a) => a.id === view.selected),
          width,
          height,
          partner,
        )
      else gl.render(scene, camera)
      const nodes = labels.current?.children
      const spacing = height / frameSpan
      const compact = !close && (spacing < 15 || Math.cos(azimuth) * spacing < 12)
      const tags: { button: HTMLElement; x: number; y: number; width: number }[] = []
      if (nodes)
        view.actors.forEach((a, i) => {
          const pose = floor.poses.get(a.id)!
          const point = floor.anchors
            .get(a.id)
            ?.clone()
            .add(
              new T.Vector3(
                0.27 * (1 - pose.standing),
                -0.492 - 0.711 * pose.standing,
                1.68 * (1 - pose.standing) + 0.22 * pose.standing,
              ),
            )
            .project(camera)
          const button = nodes[i] as HTMLElement | undefined
          if (!button || !point) return
          if (button.parentElement?.nextElementSibling?.classList.contains('rt-live-bubble')) {
            const head = floor.anchors.get(a.id)!.clone().add(new T.Vector3(0,2.12,0)).project(camera)
            button.dataset.headX = String(Math.round((1+head.x)*width/2))
            button.dataset.headY = String(Math.round((1-head.y)*height/2))
          }
          button.toggleAttribute('data-compact', compact)
          button.hidden = close
            ? a.id !== view.selected
            : Math.abs(point.x) > 1.025 || Math.abs(point.y) > 1.12
          if (button.hidden) return
          const dot = compact && a.id !== view.selected
          const minimum = a.id === view.selected ? 100 : 32
          const labelWidth = close ? 170 : Math.max(minimum, Math.min(170, spacing * (dot ? 3.38 : 4.65)))
          const y = (1 - point.y) * height * 0.5 + 6
          tags.push({ button, x: (point.x + 1) * width * 0.5, y, width: dot ? 16 : labelWidth * 0.93 })
          button.style.top = close ? '94%' : y + 'px'
          button.style.width = labelWidth + 'px'
          button.style.height = close ? '32px' : Math.min(166, (2.74 + 0.24 * pose.standing) * spacing) + 'px'
        })
      const positions = separateLabels(tags)
      tags.forEach(({ button }, i) => {
        button.style.left = close ? '50%' : positions[i] + 'px'
      })
    }
    const ray = new T.Raycaster()
    const ground = new T.Plane(new T.Vector3(0, 1, 0), -0.05)
    const projection: Picker = {
      drop(x, y, id) {
        ray.setFromCamera(new T.Vector2(x * 2 - 1, 1 - y * 2), camera)
        const hit = ray.ray.intersectPlane(ground, new T.Vector3())
        if (
          !hit ||
          Math.abs(hit.x) > floor.w / 2 ||
          hit.z > floor.d / 2 + deck ||
          hit.z < -floor.d / 2 - gallery
        )
          return
        const occupied = current.current.view.actors.flatMap((a) => {
          const p = floor.anchors.get(a.id)
          return a.id === id ? [] : a.pin ? [a.pin] : p ? [{ x: p.x, z: p.z }] : []
        })
        const position = floor.walkways.nearest({ x: hit.x, z: hit.z }, occupied)
        if (!position) return
        const point = new T.Vector3(position.x, 0.05, position.z).project(camera)
        if (Math.abs(point.x) > 1 || Math.abs(point.y) > 1) return
        return { x: (1 + point.x) / 2, y: (1 - point.y) / 2, position }
      },
      // Project the body too. Overlapping labels can slide away from their actor.
      hit(x, y) {
        let result: string | undefined,
          best = Infinity
        for (const [id, anchor] of floor.anchors) {
          const p = anchor
            .clone()
            .add(new T.Vector3(0, 0.48, 0))
            .project(camera)
          const dx = ((p.x + 1) / 2 - x) * pw * unit
          const dy = ((1 - p.y) / 2 - y) * ph * unit
          const score = (dx / 0.92) ** 2 + (dy / 1.58) ** 2
          if (score <= 1 && score < best) {
            best = score
            result = id
          }
        }
        return result
      },
    }
    picker.current = projection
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
      if (!other && !drag.dragging && Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < dragThreshold)
        return
      if (other) {
        const span = Math.max(1, Math.hypot(drag.x - other.x, drag.y - other.y))
        zoom = T.MathUtils.clamp(
          (zoom * Math.hypot(e.clientX - other.x, e.clientY - other.y)) / span,
          0.7,
          close ? 1.75 : 4.5,
        )
      } else if (!close && (current.current.pan || e.shiftKey)) {
        const x = (e.clientX - drag.x) * unit,
          z = ((e.clientY - drag.y) * unit) / Math.sin(elevation)
        offset.x -= x * Math.cos(azimuth) + z * Math.sin(azimuth)
        offset.z -= z * Math.cos(azimuth) - x * Math.sin(azimuth)
      } else {
        azimuth = T.MathUtils.clamp(
          azimuth - (e.clientX - drag.x) * 0.009,
          close ? -1.57 : -1.1,
          close ? 1.57 : 1.1,
        )
        elevation = T.MathUtils.clamp(elevation + (e.clientY - drag.y) * 0.006, close ? 0.029 : 0.34, 1.13)
      }
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY, dragging: true })
      project()
    }
    const wheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) return
      e.preventDefault()
      zoom = T.MathUtils.clamp(zoom * Math.exp(-e.deltaY * 0.001), 0.7, close ? 1.75 : 4.5)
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
      // The pixel view may already have installed its own picker during layout.
      if (picker.current === projection) picker.current = undefined
      canvas.removeEventListener('pointerdown', start)
      canvas.removeEventListener('pointermove', move)
      canvas.removeEventListener('lostpointercapture', end)
      canvas.removeEventListener('wheel', wheel)
      canvas.removeEventListener('webglcontextlost', lost)
      document.removeEventListener('visibilitychange', sync)
      if (labels.current)
        for (const b of Array.from(labels.current.children)) (b as HTMLElement).hidden = false
      lens?.dispose()
      floor.dispose()
      gl.dispose()
    }
  }, [signature, reset, close])
  useEffect(() => repaint.current?.(), [view, width, height, paused, zone, pan])
  return (
    <canvas
      ref={ref}
      data-pan={(pan && !close) || undefined}
      aria-hidden="true"
      onDoubleClick={() => setReset((r) => r + 1)}
    />
  )
}
