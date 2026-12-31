import type { OfficeLook } from '../../../shared/index.js'
// Original, integer-grid artwork. All dimensions are in scene pixels.
export const ink = '#292745'
export const oak = '#a96049'
export const honey = '#edaa65'
export const cream = '#fff1bd'
export const mint = '#64efd1'
export type Point = { x: number; y: number }
export class Pixels {
  constructor(readonly ctx: CanvasRenderingContext2D) {}
  box(x: number, y: number, w: number, h: number, color: string) {
    this.ctx.fillStyle = color
    this.ctx.fillRect(Math.round(x), Math.round(y), w, h)
  }
  round(x: number, y: number, w: number, h: number, color: string, cut = 2) {
    this.box(x + cut, y, w - cut * 2, h, color)
    this.box(x, y + cut, w, h - cut * 2, color)
  }
  ellipse(x: number, y: number, w: number, h: number, color: string) {
    for (let i = -h; i <= h; i++) {
      const dx = Math.round(w * Math.sqrt(1 - (i / (h + 0.25)) ** 2))
      this.box(x - dx, y + i, 2 * dx + 1, 1, color)
    }
  }
  // Place all parts in the same local coordinate system, including mirrored sprites.
  at(x: number, y: number, draw: () => void, flip = false) {
    this.ctx.save()
    this.ctx.translate(Math.round(x), Math.round(y))
    if (flip) this.ctx.scale(-1, 1)
    draw()
    this.ctx.restore()
  }
}

export function plant(p: Pixels, x: number, y: number, small = false) {
  const b = p.box.bind(p)
  p.at(x, y, () => {
    const base = small ? 6 : 14
    p.ellipse(0, 0, small ? 6 : 13, small ? 1 : 3, '#39274944')
    for (let i = 0; i < 7; i++) {
      const side = i % 2 ? -1 : 1
      const l = small ? 4 + (i % 4) : 8 + i * 3
      const shade = ['#22555b', '#2d8467', '#48a56c', '#85c95e'][i % 4]
      for (let j = 0; j < l; j++) {
        const dx = Math.round(side * ((j * (6 - i)) / 5))
        const w = Math.ceil(Math.sin((j / l) * Math.PI) * (small ? 2 : 5))
        b(dx - w, -base - j, w * 2 + 2, 1, '#263e50')
        b(dx - w + 1, -base - j, w * 2, 1, shade)
        if (j > l / 2) b(dx - w + 1, -base - j, small ? 1 : 2, 1, '#a7da68')
      }
    }
    const w = small ? 4 : 9
    p.round(-w, -base, w * 2, base + 1, ink, 1)
    b(1 - w, 1 - base, w * 2 - 2, base - 2, '#a35c50')
    b(1 - w, 1 - base, w, base - 2, '#e78a56')
    b(-w - 1, -base - 1, w * 2 + 2, 4, ink)
    b(-w, -base, w * 2, 2, '#ffcb7a')
  })
}

function books(p: Pixels, x: number, y: number, n: number) {
  for (let i = 0; i < n; i++) {
    const h = 7 + ((i * 9 + y) % 6)
    const c = ['#fdb65c', '#e36f60', '#57b7ac', '#9e80de', '#f9da8a'][(i + y) % 5]
    p.box(x + i * 5, y - h, 4, h, c)
    p.box(x + i * 5, y - h + 2, 3, 1, cream)
    p.box(x + i * 5 + 3, y - h, 1, h, '#211a4855')
  }
}
function library(p: Pixels, x: number, y: number) {
  const b = p.box.bind(p)
  b(x - 1, y + 3, 51, 58, '#42254866')
  b(x, y, 47, 58, ink)
  b(x + 2, y + 2, 43, 54, '#6e4144')
  b(x + 3, y + 2, 40, 40, '#3a2c46')
  for (const dy of [17, 33]) {
    b(x + 2, y + dy, 43, 3, oak)
    b(x + 2, y + dy, 42, 1, honey)
  }
  books(p, x + 4, y + 17, 5)
  books(p, x + 14, y + 33, 6)
  for (let i = 0; i < 3; i++) b(x + 31, y + 14 - i * 3, 10 - i, 2, [mint, cream, '#de6670'][i])
  for (const dx of [2, 24]) {
    b(x + dx, y + 37, 21, 19, oak)
    b(x + dx + 1, y + 38, 18, 16, '#bd7350')
    b(x + dx + 7, y + 40, 7, 2, ink)
    b(x + dx + 7, y + 40, 6, 1, honey)
  }
  b(x - 1, y - 2, 49, 4, ink)
  b(x, y - 1, 47, 2, honey)
  plant(p, x + 12, y - 2, true)
  plant(p, x + 8, y + 33, true)
  b(x + 28, y - 10, 12, 8, ink)
  b(x + 30, y - 9, 8, 6, '#80ced5')
  b(x + 30, y - 5, 8, 2, '#437997')
}

// Waterfront, timber beams and bookshelves are rasterized once per room.
export function paintRoom(p: Pixels, w: number, h: number, night: boolean, room: OfficeLook['room'] = 'harbor') {
  const b = p.box.bind(p)
  const c = w / 2
  b(0, 0, w, h, night ? '#41436a' : '#ecb17b')
  for (let x = 0; x < w; x += 18) b(x, 0, 1, 83, '#50314b25')
  b(0, 75, w, 12, ink)
  b(0, 76, w, 8, oak)
  b(0, 77, w, 2, honey)
  for (let y = 87; y < h; y += 12) {
    b(0, y, w, 12, night ? '#493d62' : '#bb7055')
    b(0, y, w, 11, y % 5 < 2 ? (night ? '#71526a' : '#dc9162') : night ? '#795969' : '#e79e69')
    b(0, y, w, 1, night ? '#936678' : '#f8be79')
    for (let x = (y * 11) % 76; x < w + 76; x += 76) {
      b(x, y, 1, 11, night ? '#513c5b' : '#c77958')
      b(x - 26, y + 4, 14, 1, '#62315522')
      b(x - 23, y + 6, 5, 1, '#ffc87b44')
      b(x + 3, y + 9, 5, 1, '#62315522')
      b(x + 17, y + 8, 21, 1, '#ffd48e30')
    }
  }
  b(0, 87, w, 8, '#64375655')
  if (room === 'orbit') {
    b(0, 0, w, h, '#253351')
    for (let y = 87; y < h; y += 32)
      for (let x = 0; x < w; x += 48) {
        b(x + 1, y, 46, 30, night ? '#3e5274' : '#7484a2')
        b(x + 2, y, 45, 1, '#adbbdc')
        b(x + 5, y + 4, 6, 1, '#384874')
        if (y === 87 || y >= h - 32) b(x + 12, y + 25, 24, 2, '#79f8ec')
      }
  } else if (room === 'forest') {
    b(0, 0, w, 76, night ? '#3f4656' : '#69876e')
    b(0, 86, w, h - 86, '#622b1c45')
    for (let y = 95; y < h - 32; y += 96) {
      p.round(28, y, w - 56, 69, ink, 4)
      p.round(30, y + 2, w - 60, 65, '#40736c', 3)
      for (const dy of [6, 62]) b(32, y + dy, w - 64, 1, '#d9b877')
      for (let x = 36; x < w - 40; x += 9) b(x, y + 3, 4, 2, cream)
    }
  }
  // The harbor window
  const left = 62,
    right = w - 62,
    span = right - left
  b(left - 5, 4, span + 10, 72, ink)
  b(left - 3, 6, span + 6, 67, oak)
  const sky = p.ctx.createLinearGradient(0, 6, 0, 65)
  sky.addColorStop(0, night ? '#182452' : '#59bde1')
  sky.addColorStop(0.72, night ? '#684e92' : '#a2e8f3')
  sky.addColorStop(1, night ? '#ef847f' : '#ffe9b3')
  p.ctx.fillStyle = sky
  p.ctx.fillRect(left, 7, span, 62)
  for (let i = 0; i < 35; i++) {
    const x = left + 13 + ((i * 97) % (span - 28)),
      y = 14 + ((i * 23) % 30)
    if (night) {
      b(x, y, 1, 1, cream)
      if (i % 6 === 0) {
        b(x - 1, y, 3, 1, '#f9dcab')
        b(x, y - 1, 1, 3, cream)
      }
    } else if (i % 5 === 0) {
      for (let j = 0; j < 5; j++) {
        const s = (j + i) % 4
        p.round(x + j * 5 - 11, y - s * 2, 10, 6 + s * 2, '#f4ffffbc')
      }
      b(x - 10, y + 6, 22, 2, '#c4f4f5')
    }
  }
  const sun = c + Math.round(span * 0.26)
  p.ellipse(sun, 31, 15, 15, '#fff9c233')
  p.ellipse(sun, 31, 10, 10, night ? '#fff7cf' : '#fff9cf')
  if (night) p.ellipse(sun + 4, 28, 8, 9, '#3e386f')
  for (let x = left; x < right; x++) {
    const dx = x - left
    const y = 45 + Math.round(4 * Math.sin(x * 0.066) + 3 * Math.cos(x * 0.14))
    b(x, y, 1, 59 - y, night ? '#5b567f' : '#78bbce')
    if (Math.abs(x - c) > span * 0.2 || dx % 137 < 31) {
      const roof = 38 + ((Math.floor(dx / 8) * 31) % 19)
      b(x, roof, 1, 59 - roof, night ? '#2d385c' : '#4785aa')
      for (let j = roof + 2; j < 57; j += 4)
        if (x % 3 === 0 && (x + j) % 5) b(x, j, 1, 2, night ? '#f8b868' : '#9edce1')
    }
  }
  b(left, 58, span, 11, night ? '#235685' : '#2fa6bc')
  for (let x = left; x < right - 8; x += 5)
    b(x, 59 + ((x * 7) % 9), 3 + (x % 5), 1, night ? '#5981aa' : '#9eeaeb')
  for (let j = 0; j < 5; j++) b(sun - 7 + (j % 3), 58 + j * 2, 14 - j * 2, 1, cream)
  // Lighthouse and breakwater
  const tower = c - Math.round(span * 0.26)
  b(tower - 14, 56, 26, 3, '#244668')
  b(tower - 3, 38, 7, 18, cream)
  b(tower - 3, 42, 7, 5, '#dc5b54')
  b(tower - 3, 52, 7, 3, '#dc5b54')
  b(tower - 5, 32, 11, 7, ink)
  b(tower - 3, 33, 7, 4, '#ffca62')
  b(tower - 4, 30, 9, 2, '#ec6953')
  b(tower - 2, 28, 5, 2, '#ec6953')
  if (room === 'forest') {
    p.ctx.fillStyle = sky
    p.ctx.fillRect(left, 7, span, 62)
    p.ellipse(sun, 28, 12, 12, cream)
    for (let x = left; x < right; x++) {
      const y = 36 + Math.floor(8 * Math.sin(x * 0.058) + 4 * Math.cos(x * 0.11))
      b(x, y, 1, 69 - y, night ? '#445578' : '#76a39c')
      const near = 43 + Math.round(6 * Math.cos(x * 0.07))
      b(x, near, 1, 69 - near, night ? '#313d5e' : '#4f8e7d')
    }
    for (let x = left + 10; x < right - 9; x += 10) {
      const y = 31 + ((x * 37) % 23)
      for (let j = 0; j < 69 - y; j++) {
        const r = Math.min(9, Math.round(j * 0.26) + Math.floor((j % 8) / 3))
        b(x - r, y + j, 2 * r + 1, 1, night ? '#203550' : '#265656')
        b(x - r, y + j, r, 1, night ? '#32596b' : '#438664')
      }
    }
  } else if (room === 'orbit') {
    b(left, 7, span, 62, night ? '#0f1436' : '#252550')
    for (let i = 1; i < 77; i++) b(left + ((i * 113) % span), 10 + ((i * 37) % 57), i % 7 === 0 ? 2 : 1, 1, cream)
    p.ellipse(sun, 36, 20, 20, '#ffab76')
    p.ellipse(sun + 4, 37, 16, 18, '#e06d71')
    for (let j = -31; j <= 31; j++) {
      if (Math.abs(j) > 18 || j < 13) b(sun + j, 38 - Math.round(j / 4), 1, 3, '#ffd690')
    }
    for (let x = left; x < right; x++) {
      const y = 51 + Math.round((x - c) ** 2 / 1400)
      if (y < 67) {
        b(x, y, 1, 69 - y, '#497ccc')
        b(x, y, 1, 2, '#87f4fa')
      }
    }
  }
  for (const x of [left, c - Math.round(span / 8), c + Math.round(span / 8), right]) {
    b(x - 3, 7, 6, 63, ink)
    b(x - 1, 8, 3, 61, night ? '#77617c' : '#996159')
    b(x + 1, 8, 1, 61, honey)
  }
  b(left - 6, 68, span + 12, 7, ink)
  b(left - 5, 69, span + 10, 4, oak)
  b(left - 5, 69, span + 10, 2, '#fbc286')
  if (!night && room !== 'orbit') {
    for (let j = 0; j < 83; j++) {
      for (const dx of [-1, 0, 1]) b(c + dx * 41 - Math.round(j * 0.58), 87 + j, 34, 1, '#ffe9a937')
    }
  }
  b(0, 0, w, 8, ink)
  b(0, 1, w, 5, '#6c4246')
  b(0, 5, w, 1, honey)
  library(p, 8, 36)
  // Notice board with a pinned calendar and paper swatches
  b(w - 53, 36, 45, 32, ink)
  b(w - 51, 38, 41, 28, '#b57351')
  b(w - 50, 39, 39, 26, '#945047')
  for (let j = 0; j < 5; j++) {
    const x = w - 47 + (j % 3) * 12,
      y = 42 + Math.floor(j / 3) * 12
    b(x + 1, y + 1, 9, 8, '#543747')
    b(x, y, 9, 8, [cream, '#86e3cf', '#f78880', '#9ccaf3', cream][j])
    b(x + 4, y - 1, 2, 2, ink)
    b(x + 2, y + 3, 6, 1, '#82465866')
  }
  p.ellipse(w - 30, 21, 11, 11, ink)
  p.ellipse(w - 30, 21, 9, 9, cream)
  b(w - 30, 15, 1, 7, ink)
  b(w - 30, 21, 5, 1, ink)
  for (const x of [w - 55, w - 34]) {
    b(x, 77, 23, 17, ink)
    b(x + 1, 78, 20, 13, oak)
    b(x + 7, 80, 7, 2, ink)
    b(x, 76, 21, 2, honey)
  }
  plant(p, w - 20, 76, true)
  books(p, w - 48, 76, 3)
  plant(p, left + 9, 68, true)
  plant(p, right - 13, 68, true)
  for (const x of [left + 28, right - 28]) {
    b(x - 1, 6, 2, 15, ink)
    p.ellipse(x, 25, 11, 10, '#fff0a42a')
    p.ellipse(x, 26, 4, 4, '#ffec98')
    p.round(x - 8, 20, 16, 6, ink)
    b(x - 5, 18, 10, 4, ink)
    b(x - 6, 22, 12, 3, '#44898a')
    b(x - 7, 25, 14, 2, cream)
  }
  for (let i = 0; i < 14; i++) {
    const x = i % 2 ? w - 6 - i * 4 : 4 + i * 4
    const n = x > w - 42 && x < w - 20 ? 1 : 2 + ((i * 17) % 5)
    for (let j = 0; j < n; j++) {
      const dx = x + (j % 2 === 0 ? 2 : -2)
      b(x, 6 + j * 4, 1, 5, '#154754')
      p.round(dx - 3, 6 + j * 4, 6, 5, j % 2 ? '#28605c' : '#40885f', 1)
      b(dx - 2, 6 + j * 4, 3, 2, '#85bf5c')
    }
  }
  for (const x of [14, w - 14]) {
    plant(p, x, 153)
    plant(p, x, h - 12)
  }
  if (night) {
    b(0, 0, w, h, '#16174637')
    for (const x of [left + 28, right - 28]) {
      const light = p.ctx.createRadialGradient(x, 26, 0, x, 26, 32)
      light.addColorStop(0, '#ffd87799')
      light.addColorStop(1, '#ffbc6400')
      p.ctx.fillStyle = light
      p.ctx.fillRect(x - 32, 0, 64, 58)
    }
  }
}
