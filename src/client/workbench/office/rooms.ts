import * as T from 'three'
import { type Workshop, ivory, ink, brass, aqua, coral } from './workshop.js'
import { commons } from './commons.js'
import { crossing } from './commute.js'
import { rowCenter } from './layout.js'

export const wing = 7.1,
  deck = 7.2
export type Zone = 'overview' | 'desks' | 'cafe' | 'meeting' | 'terrace' | 'library' | 'garden' | 'forum'
export function rooms(
  k: Workshop,
  room: T.Group,
  span: number,
  d: number,
  rows: number,
  frame: string,
  wood: string,
  rim: string,
  night: boolean,
) {
  const { group, mesh, box, ball, plant, tube, ring, shade } = k
  commons(k, room, span + wing * 2, d, frame, rim, night)
  const edge = span / 2,
    w = span + wing * 2
  const glass = new T.MeshStandardMaterial({
    color: '#92e7f1',
    roughness: 0.16,
    transparent: true,
    opacity: 0.21,
    depthWrite: false,
  })
  const coffee = '#864333',
    patio = '#c88765'
  const panel = (p: T.Group, x: number, y: number, z: number, label: string, size: number, color: string) => {
    const canvas = document.createElement('canvas')
    canvas.width = 512
    canvas.height = 128
    const c = canvas.getContext('2d')!
    c.fillStyle = color
    c.fillRect(0, 0, 512, 128)
    c.fillStyle = '#fff4cb'
    c.font = 'bold 66px system-ui'
    c.textAlign = 'center'
    c.textBaseline = 'middle'
    c.fillText(label, 256, 63)
    const mat = new T.MeshBasicMaterial({ map: k.texture(new T.CanvasTexture(canvas)) })
    mesh(p, [x, y, z], mat, 'sign' + size, () => new T.PlaneGeometry(size, size / 4))
  }
  for (let j = 0; j < rows; j++) {
    const z = rowCenter(j, rows)
    const aisle = z + crossing
    // The runner marks an uninterrupted walkway through the side rooms.
    box(room, [0, 0.05, aisle], [w - 0.57, 0.025, 2.6], night ? '#384c76' : '#e1bc97')
    for (const s of [-1, 1]) {
      box(room, [0, 0.066, aisle + s * 1.22], [w - 0.6, 0.009, 0.033], ivory)
      box(room, [s * edge, 0.41, z], [0.151, 0.762, 3.09], frame, 0.071)
      for (const q of [-1, 1]) box(room, [s * edge, 1.43, z + q * 1.49], [0.082, 2.804, 0.084], brass, 0.033)
      box(room, [s * edge, 1.712, z], [0.033, 2.05, 2.98], glass)
      box(room, [s * edge, 2.827, z], [0.102, 0.099, 3.081], rim, 0.043)
      box(room, [s * edge, 1.307, z], [0.049, 0.09, 2.98], ivory)
    }
    const cafe = group(room, -edge - wing / 2, 0, z)
    const meeting = group(room, edge + wing / 2, 0, z)
    const nook = j > 0 && j % 2 === 0
    box(cafe, [0, 0.071, -0.163], [6.56, 0.046, 4.04], nook ? '#89b799' : '#e19e78', 0.023)
    box(meeting, [0, 0.07, -0.11], [6.56, 0.043, 4.034], nook ? '#e9b577' : '#9ebfc0', 0.021)
    for (const s of [-1, 1]) {
      plant(cafe, 2.63 * s, 0.112, -1.143, 1.2)
      plant(meeting, 2.56 * s, 0.112, -1.207, 1.269)
    }
    const counter = j === 0
    if (counter) {
      box(cafe, [0, 1.625, -1.584], [4.28, 3.122, 0.261], coffee, 0.117)
      for (let n = 0; n < 19; n++)
        box(cafe, [(n - 9) * 0.217, 1.65, -1.418], [0.134, 3.057, 0.071], rim, 0.031)
      box(cafe, [0, 2.717, -1.321], [3.151, 0.77, 0.141], ink, 0.066)
      panel(cafe, 0, 2.716, -1.236, 'COFFEE', 2.795, ink)
      box(cafe, [0, 0.616, -0.502], [4.039, 1.056, 1.373], frame, 0.114)
      box(cafe, [0, 1.177, -0.484], [4.228, 0.162, 1.511], ivory, 0.063)
      // Espresso machine with two group heads and stacked cups.
      box(cafe, [-0.55, 1.679, -0.766], [1.682, 0.823, 0.541], ink, 0.096)
      box(cafe, [-0.55, 2.027, -0.588], [1.766, 0.322, 0.79], coral, 0.073)
      box(cafe, [-0.55, 1.296, -0.397], [1.686, 0.133, 0.746], ink, 0.054)
      for (const x of [-0.94, -0.194]) {
        tube(cafe, [x, 1.781, -0.36], 0.126, 0.175, brass)
        tube(cafe, [x, 1.504, -0.318], 0.134, 0.268, ivory, 0.093)
        ring(cafe, [x + 0.122, 1.525, -0.31], 0.079, 0.027, ivory)
        ball(cafe, [x, 2.028, -0.181], [0.051, 0.051, 0.033], '!' + aqua)
      }
      plant(cafe, 1.478, 1.265, -0.49, 0.842)
      for (let n = 0; n < 3; n++) tube(cafe, [0.694, 1.398 + 0.101 * n, -0.286], 0.158, 0.223, ivory, 0.094)
      for (const x of [-1.217, 0.051, 1.317]) {
        tube(cafe, [x, 0.459, 0.984], 0.055, 0.767, ink)
        tube(cafe, [x, 0.133, 0.984], 0.314, 0.067, brass)
        tube(cafe, [x, 0.852, 0.984], 0.344, 0.18, coral)
      }
    } else if (nook) {
      // A reading corner across from a small brainstorming table.
      box(cafe, [0, 1.13, -1.58], [3.77, 2.08, 0.39], frame, 0.09)
      for (let row = 0; row < 2; row++) {
        const y = 0.64 + row * 0.74
        box(cafe, [0, y, -1.29], [3.83, 0.09, 0.43], wood)
        for (let n = 0; n < 16; n++) {
          const h = 0.42 + ((n + row) % 4) * 0.061
          box(
            cafe,
            [(n - 7.5) * 0.22, y + h / 2 + 0.05, -1.28],
            [0.2, h, 0.33],
            [coral, ivory, ink, brass, aqua][(n + row * 3) % 5],
          )
        }
      }
      for (const s of [-1, 1]) {
        const chair = group(cafe, s * 1.52, 0, 0.47)
        chair.rotation.y = -s * 0.72
        box(chair, [0, 0.44, 0], [1.48, 0.7, 1.37], frame, 0.25)
        box(chair, [0, 1.04, -0.53], [1.44, 1.11, 0.4], frame, 0.18)
        box(chair, [0, 0.91, 0.09], [1.38, 0.27, 1.02], ivory, 0.12)
      }
      tube(cafe, [0, 0.45, 0.54], 0.19, 0.72, rim)
      tube(cafe, [0, 0.84, 0.54], 0.65, 0.1, ivory)
      plant(cafe, 0, 0.89, 0.54, 0.5, coral)
    } else {
      box(cafe, [0, 0.513, -0.607], [3.665, 0.775, 1.602], frame, 0.224)
      box(cafe, [0, 1.074, -1.217], [3.714, 1.533, 0.404], frame, 0.192)
      for (const s of [-1, 1]) {
        box(cafe, [s * 0.75, 0.917, -0.473], [1.472, 0.265, 1.222], '#69aba0', 0.12)
        box(cafe, [s * 1.642, 0.93, -0.52], [0.42, 0.73, 1.636], frame, 0.195)
        box(
          cafe,
          [s * 1.074, 1.349, -0.744],
          [0.715, 0.703, 0.277],
          s > 0 ? '#ffc85f' : coral,
          0.137,
        ).rotation.z = s * 0.198
      }
      tube(cafe, [0, 0.357, 1.027], 0.155, 0.544, rim)
      tube(cafe, [0, 0.65, 1.027], 0.603, 0.108, ivory)
      plant(cafe, 0, 0.704, 1.027, 0.452)
    }
    box(meeting, [0, 1.57, -1.525], [4.25, 3.028, 0.23], frame, 0.097)
    box(meeting, [0, 1.982, -1.361], [3.457, 1.693, 0.141], ivory, 0.064)
    if (!j) {
      panel(meeting, 0, 1.976, -1.267, 'MEETING', 3.144, frame)
    } else if (nook) {
      for (let n = 0; n < 8; n++) {
        const x = ((n % 4) - 1.5) * 0.7
        box(
          meeting,
          [x, n < 4 ? 2.32 : 1.68, -1.247],
          [0.49, 0.45, 0.044],
          [coral, brass, frame, aqua][(n + j) % 4],
        ).rotation.z = Math.sin(n) * 0.17
      }
      tube(meeting, [0, 0.52, 0.2], 0.31, 0.98, frame)
      tube(meeting, [0, 1.06, 0.2], 1.06, 0.17, ivory)
      for (const s of [-1, 1]) {
        for (const z of [-0.52, 0.91]) {
          tube(meeting, [s * 1.34, 0.37, z], 0.35, 0.57, frame)
          tube(meeting, [s * 1.34, 0.7, z], 0.41, 0.16, coral)
        }
      }
      continue
    } else {
      for (let n = 0; n < 6; n++) {
        box(
          meeting,
          [(n - 2.5) * 0.423, 1.658 + (0.115 * n) / 2, -1.238],
          [0.25, 0.326 + 0.115 * n, 0.045],
          n === 5 ? coral : frame,
          0.021,
        )
      }
    }
    box(meeting, [0, 0.549, 0.242], [0.674, 0.916, 1.407], frame, 0.142)
    box(meeting, [0, 1.066, 0.242], [1.796, 0.146, 2.219], ivory, 0.072)
    plant(meeting, 0, 1.145, 0.242, 0.43, coral)
    for (const s of [-1, 1])
      for (const f of [-0.313, 0.858]) {
        tube(meeting, [s * 1.334, 0.374, f], 0.102, 0.509, ink)
        box(meeting, [s * 1.334, 0.663, f], [0.816, 0.216, 0.821], frame, 0.106)
        box(meeting, [s * 1.703, 1.029, f], [0.204, 0.937, 0.83], frame, 0.098)
      }
  }
  const terrace = group(room, 0, 0, d / 2 + deck / 2)
  box(terrace, [0, -0.341, 0], [w + 0.196, 0.648, deck + 0.125], frame, 0.156)
  for (let i = 0; i < 11; i++)
    box(
      terrace,
      [0, -0.017, ((i - 5) * deck) / 11],
      [w, 0.124, deck / 11 - 0.014],
      i % 2 ? wood : patio,
      0.035,
    )
  for (let i = 0; i <= 12; i++) {
    const x = (i / 12 - 0.5) * (w - 0.16)
    box(terrace, [x, 0.608, deck / 2 - 0.063], [0.062, 1.174, 0.06], brass)
    if (i < 12)
      box(terrace, [x + (w - 0.16) / 24, 0.605, deck / 2 - 0.063], [(w - 0.16) / 12, 1.063, 0.032], glass)
  }
  box(terrace, [0, 1.219, deck / 2 - 0.061], [w, 0.107, 0.134], frame, 0.046)
  for (const s of [-1, 1]) {
    const seat = group(terrace, s * 4.62, 0, 0.771)
    seat.rotation.y = s * -0.26
    box(seat, [0, 1.038, -0.46], [3.052, 1.027, 0.198], frame, 0.095)
    for (let n = 0; n < 4; n++) box(seat, [0, 0.726, 0.254 * n - 0.289], [3.096, 0.126, 0.234], rim, 0.05)
    for (const sign of [-1, 1]) box(seat, [sign * 1.278, 0.406, 0], [0.118, 0.678, 0.859], ink, 0.053)
    plant(seat, s * 2.049, 0.048, -0.206, 1.58)
    const x = s * (w / 2 - 0.103)
    box(terrace, [x, 0.6, 0], [0.042, 1.14, deck], glass)
    box(terrace, [x, 1.22, 0], [0.139, 0.114, deck], frame, 0.05)
    box(terrace, [x * 0.68, 0.345, 2.501], [3.565, 0.601, 0.594], ivory, 0.092)
    for (let n = 0; n < 6; n++)
      plant(terrace, x * 0.68 + (n - 2.5) * 0.525, 0.645, 2.501, n % 2 ? 0.602 : 0.799, frame)
    const b = group(terrace, x - s * 2.114, 0, -0.287)
    tube(b, [0, 0.495, 0], 0.098, 0.914, rim)
    tube(b, [0, 0.969, 0], 0.768, 0.121, ivory)
    tube(b, [0, 1.892, 0], 0.036, 1.905, rim)
    tube(b, [0, 2.806, 0], 0.097, 0.696, s === 1 ? coral : '#118d89', 1.49)
    for (let n = 0; n < 12; n++) {
      const a = (n * Math.PI) / 6
      ball(
        b,
        [Math.sin(a) * 1.371, 2.453, Math.cos(a) * 1.371],
        [0.425, 0.132, 0.144],
        n % 2 ? ivory : s > 0 ? coral : '#118d89',
      ).rotation.y = a
    }
    ball(b, [0, 3.173, 0], [0.115, 0.123, 0.114], brass)
    for (const q of [-1, 1]) {
      shade(b, [q * 1.124, 0.056, 0.14], 0.507, 0.443)
      tube(b, [q * 1.124, 0.38, 0.14], 0.299, 0.644, frame)
      tube(b, [q * 1.124, 0.737, 0.14], 0.357, 0.127, ivory)
    }
  }
}
