import { Pixels, cream, honey, ink, mint, oak, plant } from './room.js'
import type { SeatActivityState } from '../activity.js'
import type { OfficeLook, OfficeFigure } from '../../../shared/index.js'
import { tile, type Sheet } from './atlas.js'

export type OfficeState = SeatActivityState | 'archived' | 'resetting'
export type Actor = {
  id: string
  skin: number
  state: OfficeState
  lead: boolean
  cast: OfficeLook['cast']
  sheet?: Sheet
  mesh?: import('./assets.js').MeshFile
  figure?: OfficeFigure
}
export function model(a: Actor) {
  return a.cast === 'mix' ? (['people', 'cats', 'robots'] as const)[a.skin % 3] : a.cast
}
const outfits = [
  ['#433348', '#774951', '#2f7193', '#70dce4'],
  ['#833f44', '#e07446', '#40655d', '#70c382'],
  ['#453570', '#9573cc', '#783f73', '#ef8caa'],
  ['#243d59', '#32788b', '#a94e41', '#ffaa57'],
  ['#814354', '#df7382', '#60519c', '#af98e9'],
  ['#804731', '#f7b352', '#296b81', '#65bdcd'],
  ['#345163', '#89abb4', '#554877', '#928ade'],
  ['#633549', '#9a475e', '#b05452', '#ff9b71'],
]
const faces = [
  ['#fff0bf', '#edac7d'],
  ['#f9bb8b', '#cb765a'],
  ['#c68368', '#894857'],
  ['#ffd2a2', '#e68e68'],
]

export function styleSeed(key: string) {
  let seed = 7
  for (const c of key) seed = (Math.imul(seed, 31) + c.charCodeAt(0)) >>> 0
  return seed
}

function person(p: Pixels, a: Actor, t: number, pose: import('./commute.js').Pose) {
  const b = p.box.bind(p)
  const [hair, light, jacket, trim] = outfits[a.skin % outfits.length]
  const [skin, shadow] = faces[(a.skin >>> 5) % 4]
  const style = (a.skin >>> 2) % 5
  const working = pose.settled
  const sip = a.state === 'seatIdle' && t % 8 > 6
  const tilt = Math.round(Math.sin(t * 1.9) + (working ? Math.sin(t * 7) * 0.55 : 0))
  const look = working || t % 9 > 4 ? 1 : 0
  const kind = model(a)
  if (a.sheet) {
    const { frames, source } = a.sheet
    const { x, y, size } = tile(frames, Math.floor(t * (working ? 7 : 4)) % frames)
    p.ctx.imageSmoothingEnabled = false
    p.ctx.drawImage(source, x, y, size, size, -21, -25 + tilt, 42, 42)
    return
  }
  if (pose.standing > 0.1) {
    for (const side of [-1, 1]) {
      const step = Math.round(Math.sin(pose.stride) * pose.walk * 3 * side)
      b(side * 6 - 3, 20, 6, 6 + step, ink)
      b(side * 6 - 3, 25 + step, 7, 3, cream)
    }
  }
  p.round(-13, 3, 27, 20, ink, 3)
  p.round(-11, 4, 23, 17, jacket, 3)
  b(-6, 4, 13, 16, trim)
  b(-3, 6, 7, 6, cream)
  b(-1, 10, 3, 7, jacket)
  p.at(look, tilt, () => {
    if (kind === 'robots') {
      b(-1, -24, 3, 8, ink)
      p.round(-3, -26, 7, 6, ink, 1)
      b(-2, -25, 5, 4, trim)
      p.round(-16, -18, 33, 25, ink, 4)
      p.round(-14, -16, 29, 21, '#cedeeb', 3)
      b(-17, -10, 3, 9, trim)
      b(15, -10, 3, 9, trim)
      p.round(-11, -13, 24, 14, '#24374f')
      for (const dx of [-6, 6]) b(dx, -9, 3, t % 3 < 0.2 ? 1 : 6, mint)
      b(-3, 3, 8, 1, jacket)
    } else if (kind === 'cats') {
      for (const x of [-14, 6]) {
        p.round(x, -22, 9, 14, ink, 1)
        b(x + 2, -19, 5, 9, '#f39287')
      }
      p.round(-15, -15, 31, 22, ink, 5)
      p.round(-13, -14, 27, 19, light, 4)
      p.round(-7, -4, 16, 9, cream)
      for (const dx of [-6, 6]) {
        b(dx, -8, 2, t % 4 < 0.2 ? 1 : 5, ink)
        b(dx < 0 ? -16 : 10, -3, 7, 1, ink)
        b(dx < 0 ? -15 : 9, 0, 7, 1, ink)
      }
      b(-1, -3, 4, 2, '#c25a65')
      b(0, -1, 2, 2, ink)
      for (let j = -1; j < 2; j++) b(j * 4, -14, 2, 4, hair)
    } else {
      // Distinct silhouettes, hair fringe and highlights
      if (style === 1 || style === 3) {
        p.round(-16, -18, 32, 27, ink, 4)
        p.round(-14, -15, 28, 22, hair, 3)
      }
      if (style === 2) {
        p.round(-12, -29, 14, 12, ink, 3)
        p.round(-10, -27, 10, 9, light, 2)
        b(-9, -22, 10, 2, trim)
      }
      p.round(-14, -21, 29, 27, ink, 4)
      p.round(-11, -19, 23, 26, ink, 3)
      p.round(-12, -19, 25, 23, hair, 4)
      p.round(-10, -12, 22, 17, shadow, 3)
      p.round(-9, -11, 21, 14, skin, 2)
      b(-12, -6, 3, 5, shadow)
      b(-10, -16, 22, 6, hair)
      b(-8, -12, 5, 4, hair)
      b(-4, -13, 5, 3, hair)
      b(8, -13, 4, 5, hair)
      b(-10, -16, 4, 10, hair)
      b(-10, -17, 4, 3, light)
      b(-7, -19, 13, 3, light)
      b(-7, -15, 7, 1, light)
      if (style === 4) {
        b(-14, -14, 28, 4, trim)
        b(-8, -12, 24, 3, ink)
        b(-8, -12, 22, 2, trim)
      } else if (style === 1) {
        b(-12, -16, 5, 5, trim)
        b(-11, -15, 3, 3, cream)
      } else if (style === 0) {
        b(-12, -7, 24, 2, ink)
        for (const x of [-7, 4]) {
          p.round(x, -8, 8, 7, ink, 1)
          b(x + 1, -7, 6, 5, skin)
        }
      } else {
        b(-12, -20, 4, 3, light)
        b(-10, -22, 5, 3, hair)
      }
      const blink = t % 4.3 < 0.19
      for (const x of [-4, 6]) {
        b(x + look, -6, 2, blink ? 1 : 4, ink)
        if (!blink) b(x + look, -6, 1, 1, cream)
      }
      b(-7, -1, 3, 1, shadow)
      b(9, -1, 2, 1, shadow)
      b(1, 0, 3, 1, '#995457')
      if (style === 3 || working) {
        b(-11, -21, 16, 2, ink)
        b(-14, -18, 2, 10, ink)
        p.round(-16, -10, 7, 10, ink, 1)
        b(-15, -8, 4, 6, trim)
        b(-14, -7, 1, 3, cream)
      }
    }
    if (a.lead) {
      b(-6, -25, 14, 5, ink)
      for (const dx of [-6, 0, 5]) b(dx, -28, 3, 5, ink)
      b(-5, -24, 12, 3, '#f6a731')
      for (const dx of [-5, 1, 6]) b(dx, -27, 1, 5, '#ffee8a')
      b(0, -24, 3, 2, '#ef6650')
    }
  })
  for (const side of [-1, 1]) {
    const ty = working ? Math.round(1.6 * Math.sin(18 * t) * side) : 0
    const lift = sip && side < 0 ? 8 : 0
    p.round(side * 10 - 4, 8, 9, 11 - lift / 2, ink, 2)
    p.round(side * 10 - 3, 9, 7, 8 - lift / 2, trim, 2)
    p.round(side * 7 - 3, 14 + ty - lift, 8, 6, ink, 1)
    b(side * 7 - 2, 15 + ty - lift, 6, 3, skin)
  }
  if (sip) mug(p, -4, 9, trim)
}

function mug(p: Pixels, x: number, y: number, color: string) {
  p.box(x + 2, y - 6, 4, 4, ink)
  p.round(x - 4, y - 8, 9, 9, ink, 1)
  p.box(x - 3, y - 7, 7, 6, color)
  p.box(x - 2, y - 7, 5, 2, '#83423d')
  p.box(x - 2, y - 5, 1, 3, cream)
}

export function station(
  p: Pixels,
  actor: Actor,
  time: number,
  selected: boolean,
  night: boolean,
  pose: import('./commute.js').Pose,
) {
  const b = p.box.bind(p)
  const t = time + (actor.skin % 29) * 0.73
  const work = pose.settled
  const alert = actor.state === 'seatApproval' || actor.state === 'resetting'
  const idle = actor.state === 'seatIdle'
  const dark = actor.state === 'archived'
  const led = alert ? '#ffb144' : idle ? '#9db0d0' : mint
  // Anchor (0,0) is the front edge of the desk.
  p.ellipse(0, 3, 51, 7, '#391e443e')
  p.ellipse(0, 5, 42, 4, '#371c4455')
  if (selected) {
    p.round(-49, -8, 98, 16, '#234f613d', 4)
    for (const sign of [-1, 1]) {
      const x = sign * 50
      b(x, -4, 2, 11, mint)
      b(x - (sign > 0 ? 6 : 0), 5, 8, 2, mint)
      b(x, -38, 2, 9, mint)
      b(x - (sign > 0 ? 6 : 0), -38, 8, 2, mint)
    }
  }
  for (const x of [-39, 31]) {
    b(x, -12, 9, 19, ink)
    b(x + 2, -10, 5, 14, oak)
    b(x + 2, -9, 2, 12, honey)
  }
  b(-31, -10, 64, 10, '#643c49')
  b(-30, -8, 62, 5, '#89524b')
  for (const x of [-26, 15]) {
    b(x, -6, 12, 4, ink)
    b(x + 1, -5, 10, 2, oak)
    b(x + 4, -5, 4, 1, honey)
  }
  p.round(-44, -25, 88, 17, ink, 2)
  p.round(-42, -24, 84, 13, night ? '#b47666' : '#ecaa70', 2)
  b(-42, -18, 84, 1, '#63395033')
  b(-42, -12, 84, 2, '#ffcf83')
  b(-42, -10, 84, 2, oak)
  b(-44, -8, 88, 2, ink)
  // Desk mat and keyboard
  p.round(-23, -22, 36, 10, '#5b4b5d')
  b(-21, -20, 29, 7, ink)
  b(-20, -19, 27, 4, '#b4c5c6')
  for (let k = 0; k < 8; k++) b(-18 + k * 3, -19, 1, 2, '#695675')
  p.at(-8, -35, () => {
    p.round(-17, -14, 35, 34, ink, 4)
    p.round(-15, -12, 31, 30, '#445579', 3)
    b(-13, -10, 27, 3, '#637d9a')
  })
  const drawPerson = () =>
    p.at(
      -8 + Math.round((pose.x + 0.27) * 24),
      -35 + Math.round(-pose.standing * 10 + (pose.z + 0.515) * 13 + pose.walk * Math.sin(pose.stride * 2) * 1.7),
      () => {
        if (pose.standing > 0.6) p.ellipse(0, 26, 15, 3, '#2814323f')
        person(p, actor, t, pose)
      },
    )
  if (pose.x < 1.89) drawPerson()
  b(-20, -14, 26, 1, '#b7bcc2')
  for (let k = 0; k < 7; k++) b(-19 + k * 4, -15, 2, 1, '#e5dcca')
  // Monitor on a swivel stand, with a changing progress display
  b(18, -21, 6, 5, ink)
  b(12, -17, 19, 2, ink)
  p.round(6, -42, 31, 22, ink, 2)
  b(8, -40, 27, 17, dark ? '#34374f' : '#24405d')
  if (!dark) {
    b(9, -39, 25, 2, '#537797')
    b(10, -39, 2, 1, '#f6b853')
    if (work || actor.state === 'seatBackgroundJob') {
      for (let i = 0; i < 4; i++) {
        b(11, -35 + i * 3, 3, 1, '#ffbb70')
        b(16, -35 + i * 3, 4 + (Math.floor(t * 6 + i * 11) % 13), 1, i % 2 ? '#91badd' : mint)
      }
      b(10, -24, (Math.floor(t * 11) % 23) + 1, 1, mint)
    } else {
      for (let j = 0; j < 7; j++) b(11 + j * 3, -26 - (j % 3), 2, 2 + (j % 3), '#558bb3')
      b(19, -34, 6, 6, led)
      b(20, -32, 1, 2, ink)
      b(23, -32, 1, 2, ink)
    }
    b(30, -22, 3, 1, led)
  }
  if (night && !dark) b(7, -41, 29, 19, '#56ddec15')
  if (actor.skin % 3 === 1) {
    for (let i = 0; i < 3; i++) {
      b(-40 + i, -19 - i * 3, 12, 4, ink)
      b(-39 + i, -18 - i * 3, 10, 2, [cream, '#d77665', mint][i])
    }
  } else plant(p, -35, -19, true)
  if (!idle || t % 8 <= 6) mug(p, 37, -14, actor.skin % 2 ? '#77d5db' : '#f88364')
  if (pose.x >= 1.89) drawPerson()
  if (alert || actor.state === 'seatUnread' || actor.state === 'seatDelegated') {
    p.at(26, -56 + Math.round(Math.sin(t * 3) * 2), () => {
      p.round(-11, -9, 23, 16, ink, 3)
      p.round(-9, -7, 19, 12, alert ? '#ffb64b' : cream, 2)
      b(-3, 7, 5, 2, ink)
      b(-3, 5, 3, 2, cream)
      if (alert) {
        b(-1, -6, 3, 6, ink)
        b(-1, 1, 3, 2, ink)
      } else if (actor.state === 'seatUnread') {
        b(-6, -5, 13, 9, ink)
        b(-5, -4, 11, 7, '#74cecc')
        for (let j = 0; j < 4; j++) {
          b(-5 + j, -4 + j, 2, 1, ink)
          b(4 - j, -4 + j, 2, 1, ink)
        }
      } else for (let i = 0; i < 3; i++) b(-5 + i * 5, -1 + Math.round(Math.sin(t * 4 - i)), 2, 2, ink)
    })
  }
}

export function lounge(p: Pixels, index: number) {
  const b = p.box.bind(p)
  p.ellipse(0, -2, 48, 9, '#592e513f')
  if (index % 3 === 1) {
    // Round meeting table
    for (const x of [-28, 28]) {
      p.round(x - 10, -31, 20, 29, ink, 4)
      p.round(x - 8, -29, 16, 24, '#527489', 3)
      b(x - 7, -24, 14, 2, '#8bb8be')
    }
    b(-6, -20, 12, 21, ink)
    b(-4, -19, 8, 17, oak)
    b(-13, 0, 26, 3, ink)
    p.ellipse(0, -17, 30, 10, ink)
    p.ellipse(0, -20, 30, 10, ink)
    p.ellipse(0, -20, 28, 8, honey)
    plant(p, 0, -22, true)
    mug(p, -15, -18, cream)
    mug(p, 15, -17, mint)
  } else if (index % 3 === 2) {
    plant(p, 26, -3)
    p.round(-32, -56, 46, 61, ink, 2)
    b(-30, -54, 42, 57, '#73455a')
    for (let i = 0; i < 2; i++) {
      const x = -28 + i * 20
      b(x, -51, 18, 31, '#cbe3d2')
      for (let j = 0; j < 3; j++) {
        b(x, -31 + j * 4, 18, 1, '#715874')
        b(x + 2 + j * 5, -47 + j * 3, 3, 6, [oak, '#388688', '#d56e61'][j])
      }
      b(x, -18, 18, 18, '#9e5b59')
      b(x + 3, -15, 12, 2, honey)
    }
    b(-13, -44, 2, 13, ink)
    b(-5, -44, 2, 13, ink)
    plant(p, -19, -56, true)
  } else {
    p.round(-43, -38, 86, 39, ink, 5)
    for (const x of [-40, 1]) {
      p.round(x, -36, 39, 27, '#378487', 3)
      b(x + 3, -35, 31, 3, '#67bec1')
      p.round(x, -15, 39, 12, '#58aba9', 2)
      b(x + 2, -14, 35, 2, '#7ecbc2')
    }
    for (const x of [-46, 34]) {
      p.round(x, -23, 13, 25, ink, 2)
      p.round(x + 2, -21, 9, 21, '#397481')
    }
    p.round(-32, -28, 16, 17, '#fcc365')
    b(-29, -24, 10, 2, cream)
    p.round(15, -26, 13, 15, '#f4906c')
  }
}
