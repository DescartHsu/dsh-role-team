import * as T from 'three'
import type { OfficeFigure } from '../../../shared/index.js'
import type { Workshop } from './workshop.js'

// Longitude follows the curved cheek instead of projecting a portrait at the
// camera. A denser profile around the mouth, nose and eye sockets shapes the face.
export function headGeometry() {
  const vertices: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const rings = 60,
    steps = 96
  for (let j = 0; j <= rings; j++) {
    const phi = (j / rings - 0.5) * Math.PI
    const y = 0.6 * Math.sin(phi),
      c = Math.cos(phi)
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps - 0.5) * Math.PI * 2
      const jaw = 1 - 0.135 * Math.pow(Math.max(0, -y / 0.6), 1.55)
      const x = 0.508 * Math.sin(a) * c * jaw
      const bump = (cx: number, cy: number, sx: number, sy: number) =>
        Math.exp(-(((x - cx) / sx) ** 2 + ((y - cy) / sy) ** 2))
      const z =
        0.492 * Math.cos(a) * c +
        0.146 * Math.max(0, -y / 0.6) ** 2 +
        (Math.cos(a) > 0
          ? 0.056 * bump(0, -0.208, 0.046, 0.048) +
            0.032 * bump(0, -0.144, 0.043, 0.12) +
            0.032 * bump(0, -0.345, 0.174, 0.1) +
            0.022 * bump(Math.abs(x), -0.21, 0.17, 0.113)
          : 0)
      vertices.push(x, y, z)
      uv.push(0.5 + a / 2.8, 0.5 + y / 1.2)
      if (i < steps && j < rings) {
        const v = j * (steps + 1) + i
        indices.push(v, v + 1, v + steps + 1, v + 1, v + steps + 2, v + steps + 1)
      }
    }
  }
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(vertices, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  g.setIndex(indices)
  g.computeVertexNormals()
  return g
}

export function expression(k: Workshop, parent: T.Group, look: OfficeFigure) {
  const canvas = document.createElement('canvas')
  canvas.width = 1024
  canvas.height = 768
  const ctx = canvas.getContext('2d')!
  // Drawing coordinates span 1400 x 1200, with the nose at the origin.
  ctx.setTransform(1024 / 1400, 0, 0, 768 / 1200, 512, 384)
  const map = k.texture(new T.CanvasTexture(canvas))
  map.anisotropy = 4
  const material = new T.MeshStandardMaterial({ map, roughness: 0.82 })
  k.mesh(parent, [0, 0, 0], material, 'portrait', headGeometry)
  function oval(x: number, y: number, w: number, h: number, c: string | CanvasGradient) {
    ctx.fillStyle = c
    ctx.beginPath()
    ctx.ellipse(x, y, w, h, 0, 0, Math.PI * 2)
    ctx.fill()
  }
  function haze(x: number, y: number, w: number, h: number, c: string) {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(w, h)
    const grad = ctx.createRadialGradient(0, 0, 0.08, 0, 0, 1)
    grad.addColorStop(0, c)
    grad.addColorStop(1, c.slice(0, 7) + '00')
    oval(0, 0, 1, 1, grad)
    ctx.restore()
  }
  let previous = ''
  return (blink: number, gaze: number, smile: number) => {
    const key = [blink, gaze, smile].join(',')
    if (previous === key) return
    previous = key
    ctx.fillStyle = look.skin
    ctx.fillRect(-700, -600, 1400, 1200)
    ctx.lineCap = 'round'
    haze(0, 207, 58, 49, '#e1584935')
    haze(0, 245, 36, 10, '#a540426b')
    haze(0, 198, 14, 9, '#fffaf2e0')
    for (const side of [-1, 1]) {
      ctx.save()
      ctx.scale(side, 1)
      haze(279, 195, 147, 82, '#fb717a68')
      haze(202, 24, 157, 95, '#b652535f')
      for (let n = 0; n < 3; n++) {
        ctx.strokeStyle = '#d359673b'
        ctx.lineWidth = 5
        ctx.beginPath()
        ctx.moveTo(251 + n * 22, 199)
        ctx.lineTo(240 + n * 22, 215)
        ctx.stroke()
      }
      ctx.fillStyle = '#543848'
      ctx.fill(new Path2D('M 78 -88 Q 183 -135 301 -72 Q 207 -107 82 -68 Z'))
      ctx.translate(192, 89)
      ctx.rotate(0.139)
      ctx.scale(1.047, 1.064 * Math.max(0.035, 1 - blink))
      const eye = new Path2D('M -108 33 C -78 -86 42 -107 103 -41 C 123 -10 93 63 35 79 Q -67 99 -108 33 Z')
      ctx.fillStyle = '#fffbff'
      ctx.fill(eye)
      ctx.save()
      ctx.clip(eye)
      const x = -2 + gaze * side
      const iris = ctx.createLinearGradient(0, -74, 0, 82)
      iris.addColorStop(0, '#131329')
      iris.addColorStop(0.37, look.eyes)
      iris.addColorStop(0.81, '#' + new T.Color(look.eyes).lerp(new T.Color('#ccf6fd'), 0.43).getHexString())
      iris.addColorStop(1, look.eyes)
      oval(x, 1, 74, 91, '#2d223c')
      oval(x, 1, 68, 84, iris)
      oval(x, -3, 34, 45, '#22192feb')
      const shade = ctx.createLinearGradient(0, -56, 0, 36)
      shade.addColorStop(0, '#34192d91')
      shade.addColorStop(1, '#23214c00')
      ctx.fillStyle = shade
      ctx.fillRect(-130, -120, 270, 165)
      oval(x - side * 22, -32, 21, 19, '#fff')
      oval(x + side * 34, 25, 10, 9, '#ecffff')
      oval(x - side * 29, 48, 15, 6, '#eaffffc7')
      ctx.restore()
      ctx.fillStyle = '#281d32'
      ctx.fill(
        new Path2D(
          'M -111 35 C -83 -83 36 -117 96 -65 L 138 -82 Q 130 -57 111 -50 L 138 -55 Q 128 -32 109 -30 Q 109 -7 98 14 C 111 -80 -43 -97 -111 35 Z',
        ),
      )
      ctx.strokeStyle = '#713944'
      ctx.lineWidth = 5
      ctx.beginPath()
      ctx.moveTo(87, 46)
      ctx.quadraticCurveTo(71, 77, 28, 81)
      ctx.stroke()
      ctx.restore()
      if (blink > 0.6) {
        ctx.save()
        ctx.scale(side, 1)
        ctx.lineWidth = 14
        ctx.strokeStyle = '#312033'
        ctx.beginPath()
        ctx.moveTo(88, 106)
        ctx.quadraticCurveTo(193, 155, 303, 90)
        ctx.stroke()
        ctx.restore()
      }
    }
    ctx.fillStyle = '#b44853'
    const y = 336 + smile
    ctx.beginPath()
    ctx.moveTo(-83, 311)
    ctx.quadraticCurveTo(0, y, 83, 311)
    ctx.quadraticCurveTo(0, y + 23 + smile, -83, 311)
    ctx.fill()
    haze(0, 368, 65, 21, '#e957655c')
    map.needsUpdate = true
  }
}
