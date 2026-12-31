import * as T from 'three'
import { aqua, brass, coral, ink, ivory, type Workshop } from './workshop.js'
import type { View } from './scene.js'
import { gallery } from './commons.js'

// Architectural cutaway. All scenery inside the deep window is geometry so the
// skyline, furniture, lamps and character silhouettes shift at different depths.
export function interior(k: Workshop, scene: T.Scene, view: View, w: number, d: number) {
  const { box, ball, group, tube, shade, plant, ring, stroke } = k
  const night = view.night,
    forest = view.room === 'forest',
    space = view.room === 'orbit'
  const wall = -d / 2 + 0.12
  const frame = space ? '#434769' : forest ? '#41786a' : '#478995'
  const rim = space ? '#8893c2' : forest ? '#b26d43' : '#d39a66'
  const wood = space ? '#777eae' : forest ? '#e9b683' : '#efc494'
  const trim = space ? '#dbe1ff' : ivory
  const room = group(scene)
  box(room, [0, -0.39, 0], [w + 0.27, 0.58, d + 0.27], frame, 0.24)
  box(room, [0, -0.21, 0], [w + 0.29, 0.085, d + 0.29], space ? '!' + aqua : brass, 0.04)
  box(room, [0, -0.123, 0], [w + 0.24, 0.23, d + 0.24], rim, 0.108)
  const planks = Math.round(d * 1.8)
  for (let i = 0; i < planks; i++) {
    const z = -d / 2 + ((i + 0.5) * d) / planks
    const len = w * (0.23 + 0.17 * (i % 4))
    for (const [x, l] of [
      [(len - w) / 2, len],
      [len / 2, w - len],
    ]) {
      box(
        room,
        [x, 0, z],
        [l - 0.012, 0.075, d / planks - 0.009],
        i % 2 ? wood : space ? '#838aba' : forest ? '#e6b27f' : '#f4cc9d',
        0.019,
      )
    }
  }
  // A glass-front miniature landscape with a shaded sky.
  const skyline = group(room, 0, 0, wall)
  const sky = night ? '#303463' : space ? '#443f82' : forest ? '#a9ddc6' : '#81d5ed'
  const span = w - 0.42
  box(skyline, [0, 1.94, -0.38], [w, 3.94, 0.24], frame, 0.09)
  box(skyline, [0, 2.24, -0.23], [span, 3.02, 0.12], '!' + sky)
  const sun = group(skyline, span * 0.17, 2.95, -0.1)
  ball(sun, [0, 0, 0], [0.41, 0.41, 0.09], night ? '!#f7f7ed' : space ? '!#e4a2ff' : '!#fff8bc')
  if (space) ring(sun, [0, 0, 0.1], 0.57, 0.042, '!#ffdda7').rotation.x = 1.24
  if (space || night) {
    for (let i = 0; i < 53; i++) {
      const r = 0.012 + (i % 4) * 0.006
      ball(
        skyline,
        [Math.sin(i * 951) * span * 0.48, 2.6 + Math.cos(i * 4.1) * 0.95, -0.1],
        [r, r, r],
        '!#f1faff',
      )
    }
  } else {
    for (const x of [-0.21, 0.32, -0.37, 0.02]) {
      const cloud = group(skyline, x * span, 3.22 + Math.sin(x * 12) * 0.31, -0.04)
      ball(cloud, [0, 0, 0], [0.56, 0.096, 0.07], '!#eefafd')
      ball(cloud, [-0.13, 0.075, 0], [0.22, 0.19, 0.09], '!#eefafd')
      ball(cloud, [0.12, 0.045, 0], [0.18, 0.128, 0.07], '!#eefafd')
    }
  }
  if (space) {
    ball(skyline, [-span * 0.07, -0.3, -0.09], [span * 0.41, 2.4, 0.3], '!#7186d7')
    ball(skyline, [-span * 0.07, -0.38, -0.025], [span * 0.41, 2.37, 0.32], '!#4755b2')
  } else {
    for (let i = 0; i < 9; i++) {
      const x = ((i - 4) * span) / 10
      ball(
        skyline,
        [x, 1.16, -0.015],
        [span * 0.1, 0.65 + Math.sin(i * 1.6) * 0.32 + (forest ? 0.73 : 0), 0.17],
        night ? '!#445682' : forest ? '!#6bb299' : '!#5db6cc',
      )
    }
    box(
      skyline,
      [0, 1.03, 0.195],
      [w - 0.28, 1.11, 0.12],
      forest ? '#72b896' : night ? '!#38578b' : '!#319cbe',
    )
    if (forest) {
      for (let i = 0; i < 27; i++) {
        const g = group(skyline, span * (i - 13) * 0.034, 1.25, 0.24)
        g.scale.setScalar(0.55 + 0.35 * (1 + Math.sin(i * 5)))
        for (let n = 0; n < 3; n++)
          tube(g, [0, 0.3 + n * 0.3, 0], 0.01, 0.81, i % 2 ? '#197365' : '#459878', 0.335 - n * 0.05)
      }
    } else {
      const beacon = group(skyline, -span * 0.185, 1.52, 0.25)
      ball(beacon, [0, 0, 0], [0.83, 0.26, 0.31], '#59a277')
      tube(beacon, [0, 0.69, 0], 0.126, 1, ivory, 0.215)
      tube(beacon, [0, 0.79, 0], 0.164, 0.23, coral, 0.185)
      tube(beacon, [0, 1.17, 0], 0.228, 0.084, ink)
      tube(beacon, [0, 1.305, 0], 0.13, 0.21, '!#fff0a7')
      tube(beacon, [0, 1.5, 0], 0.017, 0.22, coral, 0.214)
      for (const side of [-1, 1]) {
        const yacht = group(skyline, span * (side === 1 ? 0.21 : 0.025), 1.6, 0.37)
        ball(yacht, [0, 0, 0], [0.37, 0.09, 0.12], side === 1 ? coral : brass)
        tube(yacht, [0, 0.28, 0], 0.001, 0.44, ivory, 0.195)
      }
      for (let j = 0; j < 14; j++)
        box(
          skyline,
          [Math.sin(j * 7.5) * span * 0.4, 1.43 + Math.cos(j) * 0.11, 0.284],
          [0.3, 0.025, 0.025],
          '!#b7e8e6',
        )
    }
  }
  box(skyline, [0, 0.55, 0.31], [w, 1.04, 0.71], frame, 0.09)
  box(skyline, [0, 1.14, 0.4], [w + 0.03, 0.16, 0.94], wood, 0.075)
  box(skyline, [0, 3.95, 0], [w + 0.15, 0.21, 1.04], trim, 0.1)
  box(skyline, [0, 3.84, 0.47], [w, 0.051, 0.06], night ? '!#ffd79b' : brass, 0.021)
  for (const side of [-1, 1]) {
    const x = side * (w / 2 - 0.86)
    const cabinet = group(skyline, x, 0, 0.45)
    box(cabinet, [0, 2.33, 0.03], [1.58, 3.14, 0.43], rim, 0.11)
    box(cabinet, [0, 2.48, 0.25], [1.4, 2.57, 0.09], frame)
    for (const y of [1.23, 2.065, 2.92]) box(cabinet, [0, y, 0.51], [1.49, 0.09, 0.59], wood, 0.04)
    for (let j = 0; j < 7; j++) {
      const h = 0.4 + 0.19 * Math.sin(j * 4) ** 2
      box(
        cabinet,
        [-0.51 + 0.166 * j, 2.11 + h / 2, 0.48],
        [0.138, h, 0.33],
        [ivory, '#479db4', coral, '#ffba54'][j % 4],
        0.018,
      )
      box(cabinet, [-0.51 + 0.166 * j, 2.24, 0.65], [0.097, 0.024, 0.01], brass)
    }
    box(cabinet, [0, 1.67, 0.46], [1.23, 0.59, 0.53], trim, 0.05)
    box(cabinet, [0, 1.75, 0.752], [0.32, 0.054, 0.066], brass, 0.03)
    if (side < 0) plant(cabinet, -0.09, 2.97, 0.54, 0.76)
    else {
      const clock = group(cabinet, 0, 3.405, 0.45)
      ball(clock, [0, 0, 0], [0.386, 0.386, 0.09], ink)
      ring(clock, [0, 0, 0.094], 0.351, 0.028, brass)
      ball(clock, [0, 0, 0.07], [0.33, 0.33, 0.055], ivory)
      stroke(
        clock,
        [
          [-0.179, 0.132, 0.134],
          [0, 0, 0.135],
          [0.122, 0.19, 0.134],
        ],
        0.026,
        ink,
      )
    }
    box(skyline, [side * (w / 2 - 0.06), 1.97, 0.12], [0.22, 3.99, 1.1], trim, 0.065)
    box(skyline, [side * w * 0.119, 2.52, 0.519], [0.09, 2.64, 0.1], trim, 0.034)
    box(room, [side * (w / 2 - 0.046), 0.27, 0], [0.128, 0.52, d], frame, 0.054)
    box(room, [side * (w / 2 - 0.046), 0.55, 0], [0.204, 0.084, d], wood, 0.035)
    const lamp = group(skyline, side * span * 0.276, 3.97, 0.78)
    stroke(
      lamp,
      [
        [0, 0, -0.62],
        [0, 0, 0],
        [0, -0.43, 0],
      ],
      0.024,
      ink,
    )
    tube(lamp, [0, -0.46, 0], 0.083, 0.17, brass)
    ball(lamp, [0, -0.658, 0], [0.307, 0.201, 0.307], frame)
    tube(lamp, [0, -0.69, 0], 0.311, 0.069, brass)
    ball(lamp, [0, -0.74, 0], [0.247, 0.136, 0.247], '!#fff3be')
    if (night) {
      const light = new T.PointLight(0xffb867, 7, 5)
      light.position.set(0, -0.88, 0.18)
      lamp.add(light)
    }
    plant(room, side * (w / 2 - 0.53), 0.041, d / 2 - 0.59, 1.25, side === 1 ? coral : ivory)
  }
  const sunLight = new T.DirectionalLight(night ? 0xa7caff : 0xffedd5, night ? 1.45 : 1.81)
  const radius = Math.max(23, Math.hypot(w, d + gallery) / 2 + 1)
  sunLight.position.set(-8, 20, 9).multiplyScalar(radius / 23)
  sunLight.castShadow = true
  Object.assign(sunLight.shadow.camera, {
    left: -radius,
    right: radius,
    top: radius,
    bottom: -radius,
    near: 0.3,
    far: radius * 3,
  })
  sunLight.shadow.mapSize.set(1536, 1536)
  sunLight.shadow.normalBias = 0.022
  sunLight.shadow.bias = -0.00024
  scene.add(sunLight)
  scene.add(
    new T.HemisphereLight(night ? 0xbacaef : 0xfff8ee, night ? 0x9d8eac : 0xffd8c1, night ? 1.45 : 1.82),
  )
  const fill = new T.DirectionalLight(night ? 0x89cfff : 0xc1e5ff, 1.54)
  fill.position.set(4, 3, -4)
  scene.add(fill)
  const portraitFill = new T.DirectionalLight(night ? 0xffc697 : 0xffebe1, night ? 0.82 : 0.73)
  portraitFill.position.set(2, 1, 8)
  scene.add(portraitFill)
  shade(room, [0, -0.705, 0], w * 0.78, d * 0.83)
  return { room, wood, frame, rim, trim }
}
