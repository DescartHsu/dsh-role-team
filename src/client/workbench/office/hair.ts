import * as T from 'three'
import type { OfficeFigure } from '../../../shared/index.js'
import { brass, ivory, ink, type Workshop, type XYZ } from './workshop.js'

// Sweep an elliptical section along a curved strand. Its tapered ends, shaded
// roots and smaller highlight ridges stay attached when the head turns.
function lock(points: XYZ[], w: number, d: number) {
  const curve = new T.CatmullRomCurve3(points.map((pt) => new T.Vector3(...pt)))
  const verts: number[] = [],
    idx: number[] = []
  const steps = 22,
    sides = 12
  for (let i = 0; i <= steps; i++) {
    const u = i / steps
    const p = curve.getPoint(u),
      t = curve.getTangent(u)
    const n = new T.Vector3(t.y, -t.x, 0).normalize()
    const b = t.clone().cross(n).normalize()
    const s = Math.pow(Math.sin(Math.PI * (0.12 + u * 0.88)), 0.69)
    for (let j = 0; j < sides; j++) {
      const a = (j / sides) * Math.PI * 2
      const v = p
        .clone()
        .addScaledVector(n, w * s * Math.cos(a))
        .addScaledVector(b, d * s * Math.sin(a))
      verts.push(v.x, v.y, v.z)
      if (i < steps) {
        const l = sides * i + j,
          r = sides * i + ((j + 1) % sides)
        idx.push(l, r, l + sides, r, r + sides, l + sides)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(verts, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}
export function styleHead(k: Workshop, head: T.Group, look: OfficeFigure) {
  const { group, box, ball, tube, ring, stroke } = k
  const { hair, hairColor: color, accessory, outfit } = look
  const shadow = '#' + new T.Color(color).multiplyScalar(0.62).getHexString()
  const shine = '#' + new T.Color(color).lerp(new T.Color('#fffaf9'), 0.073).getHexString()
  const strand = (p: T.Group, points: XYZ[], w: number, d: number, c = color) => {
    k.mesh(p, [0, 0, 0], c, 'strand' + [...points, w, d], () => lock(points, w, d))
  }
  ball(head, [0, 0.09, -0.175], [0.572, 0.628, 0.483], shadow)
  ball(head, [0, 0.324, -0.016], [0.566, 0.41, 0.532], color)
  const hairRig = group(head, 0, 0.31, -0.302)
  if (hair === 'tail') {
    ball(hairRig, [0, 0.165, -0.245], [0.207, 0.173, 0.232], outfit)
    for (let j = -2; j <= 2; j++) {
      strand(
        hairRig,
        [
          [0, 0.15, -0.19],
          [j * 0.125, 0.1, -0.382],
          [j * 0.136, -0.46, -0.39],
          [j * 0.14 - 0.13, -1.09 + Math.abs(j) * 0.12, -0.21],
        ],
        0.122,
        0.136,
        j % 2 ? shadow : color,
      )
    }
  }
  for (const s of [-1, 1]) {
    ball(head, [s * 0.464, -0.127, -0.009], [0.096, 0.125, 0.08], look.skin)
    if (hair === 'buns') {
      ball(head, [s * 0.432, 0.476, -0.197], [0.258, 0.251, 0.249], color)
      ring(head, [s * 0.449, 0.482, -0.176], 0.22, 0.021, outfit)
      ball(head, [s * 0.541, 0.478, 0.043], [0.044, 0.044, 0.045], brass)
    }
    const l = hair === 'short' ? -0.235 : hair === 'bob' ? -0.706 : -0.546
    strand(
      head,
      [
        [s * 0.21, 0.591, 0.057],
        [s * 0.452, 0.35, 0.177],
        [s * 0.493, -0.01, 0.173],
        [s * 0.43, l, 0.145],
      ],
      0.135,
      0.218,
    )
    strand(
      head,
      [
        [s * 0.31, 0.495, -0.048],
        [s * 0.49, 0.16, -0.092],
        [s * 0.52, l * 0.49, -0.044],
        [s * 0.51, l + 0.05, -0.136],
      ],
      0.132,
      0.232,
      shadow,
    )
    strand(
      head,
      [
        [s * 0.22, 0.518, 0.274],
        [s * 0.4, 0.261, 0.332],
        [s * 0.432, -0.043, 0.292],
        [s * 0.371, l * 0.917, 0.31],
      ],
      0.069,
      0.077,
    )
    if (hair !== 'short') {
      const tip = hair === 'tail' ? -0.86 : l
      strand(
        head,
        [
          [s * 0.173, 0.629, 0.249],
          [s * 0.415, 0.296, 0.342],
          [s * 0.471, -0.175, 0.311],
          [s * 0.398, tip * 0.82, 0.26],
          [s * 0.421, tip, 0.19],
        ],
        0.038,
        0.057,
        shine,
      )
      strand(
        head,
        [
          [s * 0.268, 0.464, 0.327],
          [s * 0.435, 0.212, 0.329],
          [s * 0.419, -0.091, 0.344],
          [s * 0.33, tip * 0.94, 0.36],
        ],
        0.021,
        0.03,
      )
      strand(
        head,
        [
          [s * 0.17, 0.656, 0.215],
          [s * 0.498, 0.318, 0.246],
          [s * 0.558, -0.12, 0.17],
          [s * 0.613, tip * 0.78, 0.14],
        ],
        0.048,
        0.055,
      )
      strand(
        head,
        [
          [s * 0.156, 0.632, 0.212],
          [s * 0.354, 0.393, 0.384],
          [s * 0.402, 0.17, 0.418],
          [s * 0.456, -0.261, 0.346],
        ],
        0.012,
        0.02,
        shine,
      )
    }
    if (hair !== 'short')
      stroke(
        head,
        [
          [s * 0.36, 0.383, 0.392],
          [s * 0.424, 0.178, 0.396],
          [s * 0.44, -0.056, 0.35],
        ],
        0.007,
        shine,
      )
    if (accessory === 'headset') {
      tube(head, [s * 0.55, -0.039, 0], 0.211, 0.124, ink).rotation.z = Math.PI / 2
      tube(head, [s * 0.62, -0.039, 0], 0.19, 0.097, outfit).rotation.z = Math.PI / 2
      tube(head, [s * 0.673, -0.039, 0], 0.14, 0.02, ivory).rotation.z = Math.PI / 2
      ring(head, [s * 0.686, -0.039, 0], 0.098, 0.013, brass).rotation.y = Math.PI / 2
    }
    if (accessory === 'glasses') {
      ring(head, [s * 0.198, -0.092, 0.486], 0.16, 0.014, ink).rotation.y = s * 0.27
      stroke(
        head,
        [
          [s * 0.347, -0.063, 0.441],
          [s * 0.435, -0.067, 0.311],
          [s * 0.53, -0.061, 0.064],
        ],
        0.014,
        ink,
      )
    }
  }
  if (accessory === 'glasses')
    stroke(
      head,
      [
        [-0.055, -0.065, 0.53],
        [0, -0.048, 0.541],
        [0.055, -0.065, 0.53],
      ],
      0.015,
      ink,
    )
  if (accessory === 'headset') ring(head, [0, 0.014, 0], 0.635, 0.048, ink, Math.PI).scale.y = 1.18
  // A side part leaves both eyes free at every viewing angle.
  for (let i = 0; i < 4; i++) {
    const x = 0.17 - i * 0.098
    strand(
      head,
      [
        [x + 0.091, 0.61, 0.227],
        [x, 0.395, 0.441],
        [x - 0.125, 0.235, 0.497 - i * 0.018],
        [x - 0.304, 0.064 + i * 0.026, 0.451 - i * 0.023],
      ],
      0.091,
      0.076,
      color,
    )
    strand(
      head,
      [
        [x + 0.079, 0.562, 0.286],
        [x - 0.017, 0.372, 0.512 - i * 0.009],
        [x - 0.125, 0.231, 0.566 - i * 0.018],
        [x - 0.281, 0.082 + i * 0.023, 0.451 - i * 0.023],
      ],
      0.014,
      0.015,
      shine,
    )
  }
  strand(
    head,
    [
      [0.062, 0.662, 0.184],
      [0.003, 0.447, 0.482],
      [-0.031, 0.245, 0.548],
      [-0.125, -0.002, 0.521],
    ],
    0.058,
    0.045,
  )
  strand(
    head,
    [
      [0.113, 0.71, 0.06],
      [0.04, 0.789, 0.05],
      [-0.113, 0.799, 0.028],
      [-0.175, 0.76, 0.049],
    ],
    0.015,
    0.012,
  )
  strand(
    head,
    [
      [0.046, 0.721, 0],
      [0.201, 0.688, 0.214],
      [0.351, 0.457, 0.374],
      [0.428, 0.23, 0.395],
    ],
    0.035,
    0.033,
  )
  strand(
    head,
    [
      [0.105, 0.556, 0.254],
      [0.239, 0.373, 0.42],
      [0.317, 0.22, 0.432],
      [0.435, 0.041, 0.316],
    ],
    0.116,
    0.094,
  )
  strand(
    head,
    [
      [-0.139, 0.518, 0.311],
      [-0.29, 0.35, 0.403],
      [-0.38, 0.172, 0.39],
      [-0.466, -0.091, 0.241],
    ],
    0.103,
    0.087,
  )
  if (accessory === 'flower') {
    const bloom = group(head, 0.43, 0.203, 0.434)
    for (let n = 0; n < 5; n++) {
      const t = n * Math.PI * 0.4
      ball(bloom, [Math.cos(t) * 0.077, Math.sin(t) * 0.077, 0], [0.062, 0.061, 0.035], ivory)
    }
    ball(bloom, [0, 0, 0.034], [0.05, 0.05, 0.033], '#ffab38')
  }
  return hairRig
}
