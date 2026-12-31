import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { model, type Actor } from './sprites.js'
import { Pixels, paintRoom } from './room.js'
import { tile } from './atlas.js'
import type { View } from './scene.js'

type XYZ = [number, number, number]
const ink = '#24354e'
const white = '#fffae7'
const mint = '#5eeed0'
const colors = ['#38bdb0', '#fa8653', '#ab90e7', '#438cd4', '#e45f78', '#edb447']
const hair = ['#774243', '#28344f', '#f79c58', '#694782', '#384064', '#6c3529']

// A small scene-local geometry/material cache. All WebGL resources are released
// on view changes, including uploaded textures and the window panorama.
function studio(scene: T.Scene, view: View, portrait: boolean) {
  const geometries = new Map<string, T.BufferGeometry>()
  const materials = new Map<string, T.Material>()
  const textures: T.Texture[] = []
  const group = (parent: T.Object3D, x = 0, y = 0, z = 0) => {
    const g = new T.Group()
    parent.add(g)
    g.position.set(x, y, z)
    return g
  }
  const mesh = (
    parent: T.Object3D,
    pos: XYZ,
    color: string | T.Material,
    key: string,
    build: () => T.BufferGeometry,
  ) => {
    if (!geometries.has(key)) geometries.set(key, build())
    if (typeof color === 'string' && !materials.has(color)) {
      materials.set(
        color,
        color.startsWith('!')
          ? new T.MeshBasicMaterial({ color: color.slice(1) })
          : new T.MeshLambertMaterial({ color, flatShading: false }),
      )
    }
    const m = new T.Mesh(geometries.get(key), typeof color === 'string' ? materials.get(color) : color)
    m.position.set(...pos)
    parent.add(m)
    return m
  }
  const box = (g: T.Object3D, pos: XYZ, d: XYZ, color: string | T.Material, r = 0) =>
    mesh(g, pos, color, d.join('-') + '-' + r, () =>
      r ? new RoundedBoxGeometry(...d, 2, r) : new T.BoxGeometry(...d),
    )
  const ball = (g: T.Object3D, pos: XYZ, d: XYZ, col: string | T.Material) => {
    const m = mesh(g, pos, col, 'sphere', () => new T.SphereGeometry(1, 16, 12))
    m.scale.set(...d)
    return m
  }
  const tube = (g: T.Object3D, pos: XYZ, r: number, h: number, col: string, bottom = r) =>
    mesh(g, pos, col, 'tube' + [r, h, bottom], () => new T.CylinderGeometry(r, bottom, h, 16))
  const shadow = new T.MeshBasicMaterial({ color: '#28182c', opacity: 0.18, transparent: true, depthWrite: false })
  materials.set('shade', shadow)
  const shade = (g: T.Object3D, pos: XYZ, w: number, d: number) => ball(g, pos, [w, 0.009, d], shadow)
  const plant = (g: T.Object3D, x: number, y: number, z: number, s: number) => {
    const pot = group(g, x, y, z)
    pot.scale.setScalar(s)
    shade(pot, [0, 0.01, 0], 0.32, 0.26)
    tube(pot, [0, 0.18, 0], 0.24, 0.34, white, 0.18)
    tube(pot, [0, 0.36, 0], 0.25, 0.07, '#e59058')
    for (let i = 0; i < 7; i++) {
      const angle = i * 2.4
      const leaf = group(pot)
      leaf.rotation.y = angle
      ball(
        leaf,
        [0, 0.54 + 0.06 * (i % 3), 0.135],
        [0.1, 0.24 + i * 0.022, 0.078],
        ['#47a780', '#62ca88', '#328675'][i % 3],
      ).rotation.x = i * 0.12
    }
  }
  const night = view.night,
    orbit = view.room === 'orbit',
    forest = view.room === 'forest'
  const wood = orbit ? '#53658b' : forest ? '#a16040' : '#ba714f'
  const top = orbit ? '#c7e6f0' : forest ? '#ebac65' : '#ffcb8d'
  const cols = portrait ? 2 : 3,
    rows = 6 / cols
  const w = cols * 3.85 + 0.7,
    d = rows * 3.55 + 1.4
  const room = group(scene)
  const wall = -d / 2 + 0.08
  box(room, [0, -0.37, 0], [w + 0.2, 0.6, d + 0.2], ink, 0.14)
  box(room, [0, -0.19, 0], [w + 0.12, 0.14, d + 0.12], orbit ? '!#70e5fa' : wood, 0.06)
  box(room, [0, -0.08, 0], [w, 0.16, d], wood, 0.06)
  for (let j = 0; j < 20; j++) {
    const tint = orbit ? ['#91a3bb', '#9aaec3'] : forest ? ['#d79361', '#ca8255'] : ['#f7bd80', '#ecae70']
    box(room, [0, 0.011, -d / 2 + ((j + 0.5) * d) / 20], [w - 0.1, 0.03, d / 20 - 0.015], tint[j % 2])
  }
  // Open-front cutaway, lit panorama, pillars and a broad window seat.
  box(room, [0, 1.8, wall], [w, 0.01 + 3.6, 0.22], ink, 0.05)
  const pano = document.createElement('canvas')
  pano.width = 480
  pano.height = 76
  paintRoom(new Pixels(pano.getContext('2d')!), 480, 280, night, view.room)
  const texture = new T.CanvasTexture(pano)
  textures.push(texture)
  texture.colorSpace = T.SRGBColorSpace
  const picture = new T.MeshBasicMaterial({ map: texture })
  materials.set('picture', picture)
  mesh(room, [0, 2.09, wall + 0.121], picture, 'pano', () => new T.PlaneGeometry(w - 0.24, 2.81))
  box(room, [0, 0.39, wall + 0.21], [w, 0.73, 0.62], wood, 0.055)
  box(room, [0, 0.8, wall + 0.27], [w + 0.12, 0.14, 0.81], top, 0.04)
  box(room, [0, 3.62, wall], [w + 0.16, 0.16, 0.42], wood, 0.05)
  for (const sign of [-1, 1]) {
    box(room, [sign * (w / 2 - 0.08), 1.8, wall + 0.05], [0.2, 3.68, 0.4], wood, 0.035)
    box(room, [sign * (w / 2 - 0.09), 0.27, 0], [0.13, 0.5, d], wood, 0.03)
    box(room, [sign * (w / 2 - 0.09), 0.56, 0], [0.21, 0.1, d], top, 0.03)
    plant(room, sign * (w / 2 - 0.62), 0.86, wall + 0.36, 0.86)
    plant(room, sign * (w / 2 - 0.48), 0.03, d / 2 - 0.53, 1.4)
    const lamp = sign * w * 0.29
    tube(room, [lamp, 3.2, wall + 0.52], 0.025, 0.91, ink)
    tube(room, [lamp, 2.72, wall + 0.52], 0.105, 0.25, forest ? '#287b69' : ink, 0.28)
    tube(room, [lamp, 2.58, wall + 0.52], 0.26, 0.04, '!#fff1a8')
    ball(room, [lamp, 2.55, wall + 0.52], [0.13, 0.12, 0.13], '!#fff8c9')
    if (night) {
      const light = new T.PointLight(0xffbd77, 6, 5)
      light.position.set(lamp, 2.5, wall + 0.85)
      room.add(light)
    }
  }
  const tones = night ? 0xaaccff : 0xfff4e1
  room.add(new T.HemisphereLight(tones, 0xd7bad6, night ? 1.18 : 1.88))
  const key = new T.DirectionalLight(night ? 0x92c6ff : 0xfff1d6, night ? 1.34 : 2.04)
  key.position.set(-4, 9, 5)
  room.add(key)
  const fill = new T.DirectionalLight(0xa6deff, 1.12)
  fill.position.set(4, 5, -4)
  room.add(fill)
  type Animator = (actor: Actor, time: number, selected: boolean) => void
  function sitter(g: T.Group, a: Actor): Animator {
    const tone = colors[a.skin % colors.length],
      kind = model(a)
    const person = group(g, -0.26, 0.78, -0.48)
    const head = group(person, 0, 0.85, 0)
    const face =
      kind === 'cats'
        ? ['#f9b45c', '#c3c3ce', '#f5dec3'][a.skin % 3]
        : kind === 'robots'
          ? '#edf9ff'
          : ['#ffd6a9', '#f4b582', '#b96c4e', '#fbc997'][(a.skin >>> 5) % 4]
    const dark = hair[a.skin % hair.length]
    const eyes: T.Object3D[] = [],
      arms: T.Group[] = []
    const sheet = a.sheet
    let avatar: T.Sprite | undefined, map: T.Texture | undefined
    if (sheet) {
      map = new T.Texture(sheet.source)
      map.colorSpace = T.SRGBColorSpace
      map.needsUpdate = true
      map.magFilter = T.NearestFilter
      textures.push(map)
      const mat = new T.SpriteMaterial({ map, alphaTest: 0.2, transparent: true })
      materials.set('sprite-' + a.id, mat)
      avatar = new T.Sprite(mat)
      avatar.scale.setScalar(1.82)
      avatar.position.y = 0.76
      person.add(avatar)
    } else {
      box(person, [0, 0.25, 0], [0.72, 0.7, 0.58], tone, 0.2)
      box(person, [0, 0.43, 0.26], [0.29, 0.18, 0.09], white, 0.04)
      box(head, [0, 0, 0], [0.94, 0.84, 0.82], face, 0.28)
      if (kind === 'people') {
        box(head, [0, 0.28, -0.055], [1.02, 0.43, 0.88], dark, 0.195)
        box(head, [-0.27, 0.18, 0.318], [0.48, 0.24, 0.16], dark, 0.09).rotation.z = 0.23
        for (const dir of [-1, 1]) {
          ball(head, [dir * 0.45, 0.025, -0.06], [0.105, 0.26, 0.28], dark)
          if (a.skin % 2 === 0) ball(head, [dir * 0.54, 0.01, 0], [0.1, 0.21, 0.19], tone)
        }
        if (a.skin % 2 === 1) ball(head, [0.22, 0.47, -0.21], [0.26, 0.22, 0.22], dark)
      } else if (kind === 'robots') {
        box(head, [0, 0.015, 0.33], [0.86, 0.51, 0.23], ink, 0.11)
        tube(head, [0, 0.52, 0], 0.026, 0.33, ink)
        ball(head, [0, 0.695, 0], [0.09, 0.09, 0.09], '!' + tone)
        for (const dir of [-1, 1]) box(head, [0.49 * dir, 0, 0], [0.14, 0.34, 0.28], tone, 0.055)
      } else {
        for (const dir of [-1, 1]) {
          tube(head, [0.32 * dir, 0.44, 0], 0.025, 0.45, face, 0.22).rotation.z = -dir * 0.18
          tube(head, [0.32 * dir, 0.44, 0.09], 0.008, 0.28, '#ea8a82', 0.12).rotation.z = -dir * 0.18
        }
        ball(head, [0, -0.16, 0.4], [0.185, 0.123, 0.055], white)
        ball(head, [0, -0.1, 0.45], [0.052, 0.042, 0.025], '#934a50')
      }
      for (const side of [-1, 1]) {
        eyes.push(
          ball(
            head,
            [side * 0.185, -0.02, kind === 'robots' ? 0.451 : 0.409],
            [0.045, 0.076, 0.025],
            kind === 'robots' ? '!' + mint : ink,
          ),
        )
        if (kind !== 'robots') ball(head, [side * 0.29, -0.12, 0.37], [0.064, 0.035, 0.027], '#ef8a80')
        const arm = group(person, 0.36 * side, 0.36, 0.08)
        arms.push(arm)
        box(arm, [0, 0, 0.17], [0.22, 0.23, 0.47], tone, 0.105)
        ball(arm, [0, 0, 0.47], [0.112, 0.116, 0.13], face)
      }
      for (const side of [-1, 1]) {
        box(g, [-0.26 + side * 0.18, 0.54, -0.185], [0.27, 0.32, 0.6], ink, 0.08)
        box(g, [-0.26 + side * 0.18, 0.28, 0.04], [0.26, 0.225, 0.37], white, 0.06)
      }
    }
    if (a.lead) {
      tube(head, [0, 0.77, 0], 0.26, 0.12, '#ffb220', 0.22)
      for (let j = -1; j <= 1; j++) tube(head, [j * 0.16, 0.88, 0.07], 0.015, j === 0 ? 0.22 : 0.16, '#ffd347', 0.085)
    }
    return (agent, t) => {
      const working = agent.state === 'seatWorking'
      head.rotation.y = working ? 0.29 : Math.sin(t * 0.95) * 0.28
      head.rotation.x = working ? -0.15 + 0.04 * Math.cos(7 * t) : -0.32 + 0.04 * Math.sin(3 * t)
      person.position.y = 0.78 + 0.023 * Math.sin(2 * t)
      eyes.forEach((e) => (e.scale.y = t % 4 < 0.13 ? 0.012 : 0.076))
      arms.forEach(
        (arm, i) =>
          (arm.rotation.x = 0.46 + (working ? 0.16 * Math.sin(t * 14 + i * Math.PI) : 0.09 * Math.sin(t * 2))),
      )
      if (map && sheet) {
        const { size, x, y } = tile(sheet.frames, Math.floor(t * (working ? 7 : 4)) % sheet.frames)
        map.repeat.set(size / 160, size / 160)
        map.offset.set(x / 160, 1 - (y + size) / 160)
      }
    }
  }
  const anchors = new Map<string, T.Vector3>()
  const animate: Animator[] = []
  const emptyCount = 6 - view.actors.length
  for (let i = 0; i < 6; i++) {
    const a = view.actors[i]
    const col = !portrait && i < 2 && (emptyCount === 5 || emptyCount < 4) ? 1 - i : i % cols
    const x = (col - (cols - 1) / 2) * 3.85,
      z = (Math.floor(i / cols) - (rows - 1) / 2) * 3.55 + 0.34
    const g = group(room, x, 0, z)
    if (!a) {
      if (i % 2 === 0) {
        box(g, [0, 0.08, 0], [3, 0.09, 2.4], '#73aba5', 0.04)
        for (const dx of [-0.97, 0.97]) {
          tube(g, [dx, 0.39, 0.04], 0.39, 0.53, '#f08556')
          tube(g, [dx, 0.68, 0.04], 0.41, 0.11, '#ffb76b')
        }
        tube(g, [0, 0.45, 0], 0.17, 0.78, wood)
        tube(g, [0, 0.89, 0], 0.8, 0.13, top)
        plant(g, 0, 0.96, 0, 0.55)
      } else {
        shade(g, [0, 0.036, 0], 1.5, 0.84)
        box(g, [0, 0.39, 0], [2.86, 0.55, 1.3], '#387e80', 0.18)
        box(g, [0, 0.9, -0.48], [2.8, 1.15, 0.4], '#459790', 0.19)
        for (const dx of [-1.25, 1.25]) {
          box(g, [dx, 0.74, 0], [0.34, 0.55, 1.22], '#439385', 0.13)
          box(g, [dx * 0.45, 0.677, 0.1], [1.08, 0.24, 0.98], '#61b3a1', 0.11)
          box(g, [dx * 0.6, 1.11, -0.12], [0.63, 0.62, 0.21], dx < 0 ? '#fca44f' : '#f58e6e', 0.09).rotation.z =
            dx * 0.18
        }
      }
      continue
    }
    anchors.set(a.id, new T.Vector3(x, 0.85, z + 1.09))
    box(g, [0, 0.06, 0], [3.29, 0.045, 2.72], forest ? '#417c69' : orbit ? '#475677' : '#dc9562', 0.02)
    const band = box(g, [0, 0.092, 1.38], [2.8, 0.046, 0.095], '!' + mint, 0.02)
    shade(g, [0, 0.09, 0.2], 1.58, 1.06)
    // Chair and desk
    box(g, [-0.26, 0.88, -0.86], [1.06, 1.27, 0.34], ink, 0.15)
    box(g, [-0.26, 0.63, -0.5], [0.98, 0.21, 0.82], ink, 0.09)
    tube(g, [-0.26, 0.33, -0.58], 0.08, 0.51, ink)
    for (const side of [-1, 1]) {
      box(g, [side * 1.12, 0.505, 0.51], [0.17, 0.84, 1.02], wood, 0.04)
      box(g, [side * 1.12, 0.12, 0.51], [0.2, 0.1, 1.1], ink, 0.03)
    }
    box(g, [0, 0.935, 0.49], [2.87, 0.18, 1.21], top, 0.068)
    box(g, [0, 0.8, 0.93], [2.21, 0.23, 0.08], wood, 0.03)
    box(g, [-0.24, 1.04, 0.37], [0.85, 0.06, 0.28], ink, 0.02)
    for (let j = 0; j < 6; j++) box(g, [-0.56 + j * 0.13, 1.074, 0.36], [0.096, 0.01, 0.16], '#bac5d7')
    plant(g, -1.12, 1.032, 0.57, 0.44)
    const screen = group(g, 0.72, 1.43, 0.53)
    screen.rotation.y = -0.28
    box(screen, [0, -0.33, 0], [0.11, 0.18, 0.12], ink)
    box(screen, [0, -0.4, 0], [0.45, 0.064, 0.3], ink, 0.02)
    box(screen, [0, 0, 0], [0.94, 0.62, 0.11], ink, 0.05)
    box(screen, [0, 0, 0.06], [0.825, 0.51, 0.015], '!#254674')
    const bars = Array.from({ length: 4 }, (_, j) =>
      box(screen, [-0.09, 0.15 - 0.098 * j, 0.072], [0.54, 0.036, 0.01], j === 1 ? '!#ffbf6b' : '!#55dcd6'),
    )
    const move = sitter(g, a)
    const alert = group(g, 0.74, 2.21, 0.13)
    ball(alert, [0, 0, 0], [0.206, 0.206, 0.206], '!#ffaf32')
    box(alert, [0, 0.045, 0.201], [0.049, 0.123, 0.02], ink)
    box(alert, [0, -0.082, 0.201], [0.05, 0.05, 0.02], ink)
    const unread = group(g, 0.74, 2.2, 0.13)
    box(unread, [0, 0, 0], [0.47, 0.34, 0.08], '!#56cafe', 0.035)
    for (const sign of [-1, 1])
      box(unread, [sign * 0.09, 0.02, 0.049], [0.248, 0.04, 0.012], ink).rotation.z = sign * 0.56
    animate.push((actor, t, selected) => {
      move(actor, t, selected)
      band.visible = selected
      alert.visible = actor.state === 'seatApproval' || actor.state === 'resetting'
      unread.visible = actor.state === 'seatUnread'
      alert.position.y = unread.position.y = 2.25 + 0.057 * Math.sin(t * 3)
      bars.forEach((bar, j) => {
        bar.scale.x =
          actor.state === 'seatWorking' || actor.state === 'seatBackgroundJob'
            ? 0.34 + ((t * 1.06 + j * 0.28) % 1) * 0.74
            : 0.32 + j * 0.16
        bar.position.x = -0.306 + 0.27 * bar.scale.x
      })
    })
  }
  const couriers = Array.from({ length: 6 }, () => {
    const letter = group(scene)
    box(letter, [0, 0, 0], [0.44, 0.29, 0.09], '!#ffe496', 0.03)
    for (const side of [-1, 1])
      box(letter, [side * 0.092, 0.025, 0.052], [0.24, 0.036, 0.02], wood).rotation.z = side * 0.61
    return letter
  })
  return {
    w,
    d,
    anchors,
    update(state: View, t: number) {
      animate.forEach((fn, i) => {
        const actor = state.actors[i]
        if (actor) fn(actor, t + (actor.skin % 19) * 0.72, state.selected === actor.id)
      })
      const edges = state.links.filter((e) => anchors.has(e.from) && anchors.has(e.to))
      couriers.forEach((letter, i) => {
        const edge = edges[i]
        letter.visible = !!edge
        if (!edge) return
        const a = anchors.get(edge.from)!,
          b = anchors.get(edge.to)!
        const k = (t * 0.29 + i * 0.31) % 1
        letter.position.copy(a).lerp(b, k)
        letter.position.z -= 1
        letter.position.y = 2.68 + 0.78 * Math.sin(k * Math.PI)
        letter.rotation.z = 0.14 * Math.sin(t * 5)
      })
    },
    dispose() {
      geometries.forEach((g) => g.dispose())
      materials.forEach((m) => m.dispose())
      textures.forEach((t) => t.dispose())
      scene.clear()
    },
  }
}

export function Diorama({
  view,
  width,
  height,
  paused,
  labels,
  onError,
}: {
  view: View
  width: number
  height: number
  paused: boolean
  labels: React.RefObject<HTMLDivElement>
  onError(): void
}) {
  const ref = useRef<HTMLCanvasElement>(null)
  const current = useRef({ view, width, height, paused })
  const repaint = useRef<() => void>()
  const [reset, setReset] = useState(0)
  const portrait = width / height < 1.2
  const signature = JSON.stringify([
    view.room,
    view.night,
    portrait,
    view.actors.map((a) => [a.id, a.skin, a.cast, a.lead, a.sheet?.source.src]),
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
    gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75))
    const scene = new T.Scene()
    const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 110)
    const floor = studio(scene, current.current.view, portrait)
    let azimuth = portrait ? 0.09 : 0.25,
      elevation = 0.76,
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
        gl.setSize(width, height, false)
        pw = width
        ph = height
      }
      const sa = Math.abs(Math.sin(azimuth)),
        ca = Math.abs(Math.cos(azimuth))
      const span = ((floor.w * ca + floor.d * sa + 0.5) * height) / width
      const tall = (floor.d * ca + floor.w * sa) * Math.sin(elevation) + 3.97 * Math.cos(elevation) + 0.5
      camera.top = Math.max(span, tall) / 2 / zoom
      camera.right = (camera.top * width) / height
      camera.left = -camera.right
      camera.bottom = -camera.top
      camera.position.set(Math.sin(azimuth) * 24, 1.57 + 24 * Math.tan(elevation), Math.cos(azimuth) * 24)
      camera.lookAt(0, 1.57, 0)
      camera.updateProjectionMatrix()
      camera.updateMatrixWorld()
      floor.update(view, elapsed)
      gl.render(scene, camera)
      const nodes = labels.current?.children
      if (nodes)
        view.actors.forEach((a, i) => {
          const point = floor.anchors.get(a.id)?.clone().project(camera)
          const button = nodes[i] as HTMLElement | undefined
          if (!button || !point) return
          button.style.left = (point.x + 1) * 50 + '%'
          button.style.top = (1 - point.y) * 50 + '%'
          button.style.width = Math.min(170, (2.87 * height) / (2 * camera.top)) + 'px'
          button.style.height = Math.min(139, (2.1 * height) / (2 * camera.top)) + 'px'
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
        azimuth = T.MathUtils.clamp(azimuth - (e.clientX - drag.x) * 0.009, -1.1, 1.1)
        elevation = T.MathUtils.clamp(elevation + (e.clientY - drag.y) * 0.006, 0.54, 1.13)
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
      floor.dispose()
      gl.dispose()
    }
  }, [signature, reset])
  useEffect(() => repaint.current?.(), [view, width, height, paused])
  return <canvas ref={ref} aria-hidden="true" onDoubleClick={() => setReset((r) => r + 1)} />
}
