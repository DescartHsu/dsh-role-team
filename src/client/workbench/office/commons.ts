import * as T from 'three'
import { type Workshop, ink, ivory, brass, coral } from './workshop.js'

export const gallery = 7.76
// Keep the front edge of the entire gallery clear as a connecting hallway.
export function commons(
  k: Workshop,
  room: T.Group,
  w: number,
  d: number,
  frame: string,
  rim: string,
  night: boolean,
) {
  const { group, box, tube, ball, plant, shade } = k
  const hall = group(room, 0, 0, -d / 2 - gallery / 2)
  const pitch = w / 3
  box(hall, [0, 0.057, 3.36], [w - 0.3, 0.029, 2.48], night ? '#394a72' : '#dfb791')
  for (const s of [-1, 1]) {
    box(hall, [0, 0.078, 3.36 + s * 1.13], [w - 0.3, 0.016, 0.035], ivory)
    const x = s * pitch * 0.5
    box(hall, [x, 0.438, -0.864], [0.638, 0.791, 4.825], frame, 0.097)
    for (let n = 0; n < 7; n++) {
      plant(hall, x, 0.821, (n - 3) * 0.674 - 0.864, n % 2 ? 0.751 : 1.07)
    }
  }
  const lounge = group(hall, -pitch, 0, -0.744)
  const garden = group(hall, 0, 0, -0.744)
  const lab = group(hall, pitch, 0, -0.744)
  const rug = (o: T.Group, c: string) => {
    box(o, [0, 0.056, 0], [pitch - 0.987, 0.042, 5.084], c, 0.02)
    for (const s of [-1, 1]) box(o, [0, 0.082, s * 2.307], [pitch - 1.32, 0.016, 0.064], ivory)
  }
  rug(lounge, night ? '#875984' : '#e5a184')
  rug(lab, night ? '#596696' : '#80b6b5')
  const colors = ['#497083', '#ffa653', '#f6e5bf', '#63baac', '#cc6152', '#6871ac']
  const shelves = group(lounge, 0, 0, -1.861)
  const length = Math.min(6.6, pitch - 2.2)
  box(shelves, [0, 1.439, -0.235], [length, 2.676, 0.42], rim, 0.08)
  for (let row = 0; row < 4; row++) {
    const y = 0.167 + row * 0.65
    box(shelves, [0, y, 0], [length + 0.153, 0.098, 0.674], ivory, 0.043)
    for (let n = 0; n < 30; n++) {
      const height = 0.38 + 0.064 * ((n * 13 + row) % 3)
      box(
        shelves,
        [((n - 14.5) * length) / 31, y + 0.053 + height / 2, 0.102],
        [length / 33, height, 0.28],
        colors[(n * 7 + row * 3 + Math.floor(n / 5)) % 6],
      )
    }
  }
  box(shelves, [0, 2.777, 0], [length + 0.153, 0.128, 0.697], ivory, 0.054)
  const chair = (o: T.Group, x: number, z: number, angle: number, color: string) => {
    const seat = group(o, x, 0, z)
    seat.rotation.y = angle
    shade(seat, [0, 0.095, 0], 1.161, 0.948)
    box(seat, [0, 0.56, 0], [1.526, 0.848, 1.399], color, 0.293)
    box(seat, [0, 1.108, -0.613], [1.521, 1.267, 0.424], color, 0.21)
    box(seat, [0, 0.985, 0.101], [1.169, 0.231, 1.069], ivory, 0.113)
    for (const s of [-1, 1]) box(seat, [s * 0.676, 0.878, 0], [0.35, 0.487, 1.224], color, 0.152)
  }
  for (const s of [-1, 1]) {
    chair(lounge, s * 2.099, 0.713, -s * 0.94, frame)
    const lamp = group(lounge, s * (pitch / 2 - 1.126), 0, -0.713)
    tube(lamp, [0, 0.188, 0], 0.399, 0.127, ink)
    tube(lamp, [0, 1.278, 0], 0.038, 2.111, brass)
    tube(lamp, [0, 2.28, 0], 0.335, 0.679, '!#fff2bd', 0.563)
  }
  tube(lounge, [0, 0.44, 0.834], 0.129, 0.731, brass)
  tube(lounge, [0, 0.842, 0.834], 0.918, 0.146, ivory)
  for (let n = 0; n < 3; n++)
    box(lounge, [0, 0.973 + n * 0.115, 0.838], [0.719, 0.111, 0.948], colors[n * 2 + 1], 0.019).rotation.y =
      n * 0.19
  // Tall trees on an island. Short planks form the border of the pool.
  tube(garden, [0, 0.147, 0], 2.54, 0.202, frame)
  tube(garden, [0, 0.26, 0], 2.457, 0.103, night ? '#3491bd' : '#59cecc')
  tube(garden, [0, 0.301, 0], 1.105, 0.236, '#819e6a')
  for (let n = 0; n < 26; n++) {
    const a = (2 * Math.PI * n) / 26
    box(garden, [Math.sin(a) * 2.505, 0.317, Math.cos(a) * 2.505], [0.588, 0.184, 0.308], rim, 0.058).rotation.y =
      a
  }
  for (let n = 0; n < 3; n++) {
    const x = (n - 1) * 0.655,
      z = n === 1 ? -0.411 : 0.35
    const y = n === 1 ? 3.024 : 2.078
    tube(garden, [x, 0.394 + y / 2, z], 0.113, y, rim, 0.173)
    for (let j = 0; j < 6; j++) {
      const a = j * 2.4
      ball(
        garden,
        [x + 0.46 * Math.sin(a), y + j * 0.149, z + 0.487 * Math.cos(a)],
        [0.685, 0.757, 0.656],
        ['#399a80', '#64b892', '#a6ce76'][j % 3],
      )
    }
  }
  for (const s of [-1, 1]) {
    const x = s * (pitch / 2 - 1.465)
    box(garden, [x, 0.575, 0], [0.963, 0.916, 3.239], frame, 0.148)
    for (let n = 0; n < 9; n++) box(garden, [x, 1.012, (n - 4) * 0.344], [1.006, 0.131, 0.308], rim, 0.05)
  }
  // Whiteboard, colored notes, and an informal discussion circle.
  box(lab, [0, 1.846, -1.978], [4.974, 2.366, 0.181], ink, 0.081)
  box(lab, [0, 1.846, -1.873], [4.765, 2.181, 0.041], ivory)
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 1.087
    box(lab, [x, 2.561, -1.816], [0.876, 0.121, 0.062], frame)
    for (let j = 0; j < 3 - (i % 3); j++)
      box(lab, [x, 2.176 - j * 0.479, -1.818], [0.593, 0.382, 0.057], colors[(i + j) % 6], 0.025).rotation.z =
        0.08 * Math.sin(i * 2 + j)
  }
  for (const s of [-1, 1]) {
    box(lab, [s * 1.606, 0.624, -1.976], [0.077, 1.196, 0.077], brass)
    chair(lab, s * 2.758, 0.315, -s * 1.38, coral)
    plant(lab, s * (pitch / 2 - 1.069), 0.088, -1.703, 1.67)
  }
  tube(lab, [0, 0.464, 0.408], 0.246, 0.81, ink)
  tube(lab, [0, 0.912, 0.408], 1.361, 0.152, ivory)
  plant(lab, 0, 1.003, 0.408, 0.695, frame)
  for (const s of [-1, 1]) {
    tube(lab, [s * 1.15, 0.362, 1.82], 0.41, 0.539, frame)
    tube(lab, [s * 1.15, 0.694, 1.82], 0.46, 0.162, '#ffbb53')
  }
}
