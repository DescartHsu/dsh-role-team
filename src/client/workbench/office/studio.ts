import * as T from 'three'
import { gallery } from './commons.js'
import { rooms, wing, deck } from './rooms.js'
import { type Relay, stops, choreography } from './relay.js'
import { parseRig } from './rig.js'
import { interior } from './interior.js'
import { character, type Animator } from './character.js'
import { type Commute, deskPitch, rowPitch, pathFor, type Pose } from './commute.js'
import { workshop, brass, ink, ivory, aqua, coral } from './workshop.js'
import type { View } from './scene.js'

export function studio(
  scene: T.Scene,
  view: View,
  portrait: boolean,
  paths: Map<string, Commute>,
  relay: Relay,
  redraw: () => void,
  failed: () => void,
) {
  const k = workshop()
  const { group, box, ball, shade, plant, stroke, tube, ring } = k
  const cols = portrait ? 2 : 3,
    rows = 6 / cols
  const span = cols * deskPitch + 1.35,
    w = span + 2 * wing,
    d = rows * rowPitch + 2.88
  const { room, wood, frame, rim, trim } = interior(k, scene, view, w, d + gallery)
  room.position.z = -gallery / 2
  const annex = group(room, 0, 0, gallery / 2)
  rooms(k, annex, span, d, rows, frame, wood, rim, view.night)
  const anchors = new Map<string, T.Vector3>()
  const animate: Animator[] = []
  const poses = new Map<string, Pose>()
  const callbacks: (() => void)[] = []
  const stations: T.Group[] = []
  const material = view.room === 'orbit' ? '#505984' : view.room === 'forest' ? '#82aa89' : '#89bdc2'
  for (let i = 0; i < 6; i++) {
    const a = view.actors[i]
    const col = !portrait && i < 2 && view.actors.length !== 2 ? 1 - i : i % cols
    const x = (col - (cols - 1) / 2) * deskPitch - 0.51,
      z = (Math.floor(i / cols) - (rows - 1) / 2) * rowPitch + 0.56
    const g = group(scene, x, 0, z)
    const fixed = group(g)
    stations.push(g)
    if (!a) {
      if (i % 2 === 0) {
        tube(fixed, [0, 0.064, 0], 1.499, 0.037, material)
        for (const sx of [-1.02, 1.02]) {
          tube(fixed, [sx, 0.344, 0], 0.403, 0.526, frame, 0.36)
          tube(fixed, [sx, 0.629, 0], 0.414, 0.118, ivory)
          shade(fixed, [sx, 0.09, 0], 0.656, 0.59)
        }
        tube(fixed, [0, 0.42, 0], 0.14, 0.67, rim)
        tube(fixed, [0, 0.805, 0], 0.761, 0.119, trim)
        plant(fixed, 0, 0.871, 0, 0.61, coral)
      } else {
        shade(fixed, [0, 0.045, 0], 1.87, 1.25)
        box(fixed, [0, 0.399, 0], [2.914, 0.561, 1.317], frame, 0.225)
        box(fixed, [0, 0.917, -0.487], [2.84, 1.143, 0.419], frame, 0.194)
        for (const sx of [-1.27, 1.27]) {
          box(fixed, [sx, 0.759, 0], [0.387, 0.581, 1.227], frame, 0.179)
          box(fixed, [sx * 0.448, 0.671, 0.117], [1.088, 0.26, 1.011], material, 0.128)
          box(
            fixed,
            [sx * 0.583, 1.107, -0.106],
            [0.643, 0.635, 0.238],
            sx < 0 ? '#ffab57' : coral,
            0.116,
          ).rotation.z = sx * 0.216
        }
      }
      k.batch(fixed)
      continue
    }
    anchors.set(a.id, new T.Vector3(x, 0.755, z + 1.345))
    const active = box(g, [0, 0.067, 0], [3.505, 0.05, 2.99], '!' + aqua, 0.022)
    box(fixed, [0, 0.09, 0], [3.432, 0.056, 2.908], material, 0.027)
    shade(fixed, [0, 0.124, 0], 1.733, 1.324)
    box(fixed, [-1.655, 0.692, -0.057], [0.111, 1.208, 2.706], frame, 0.054)
    box(fixed, [-1.655, 1.321, -0.057], [0.121, 0.081, 2.71], rim, 0.039)
    for (let p = 0; p < 3; p++)
      box(fixed, [-1.591, 1.108, 0.811 - 0.32 * p], [0.019, 0.192, 0.214], p === 0 ? coral : ivory)
    const chair = group(g)
    // Upholstered task chair and a pale curved desk with brass feet.
    box(chair, [-0.27, 1.145, -0.911], [1.235, 1.348, 0.305], ink, 0.151)
    box(chair, [-0.27, 1.157, -0.846], [1.181, 1.32, 0.304], frame, 0.149)
    box(chair, [-0.27, 0.688, -0.504], [1.106, 0.221, 0.878], frame, 0.107)
    tube(chair, [-0.27, 0.37, -0.538], 0.106, 0.516, ink)
    for (const sign of [-1, 1]) {
      for (const pos of [0.199, 1.015]) {
        tube(fixed, [sign * 1.276, 0.489, pos], 0.087, 0.747, rim, 0.068)
        tube(fixed, [sign * 1.276, 0.182, pos], 0.075, 0.125, brass)
      }
    }
    box(fixed, [0, 0.84, 0.583], [2.869, 0.154, 1.199], rim, 0.069)
    box(fixed, [0, 0.939, 0.583], [3.04, 0.165, 1.345], trim, 0.082)
    box(fixed, [-0.159, 1.033, 0.559], [1.639, 0.024, 0.807], frame, 0.011)
    // Keycaps, space bar and mouse
    box(fixed, [-0.276, 1.061, 0.404], [1.025, 0.056, 0.387], ink, 0.025)
    for (let row = 0; row < 3; row++) {
      for (let n = 0; n < 11; n++) {
        if (row === 2 && n > 3 && n < 7) continue
        const wide = row === 2 && n === 3
        box(
          fixed,
          [-0.714 + n * 0.088 + (wide ? 0.132 : 0), 1.098, 0.296 + row * 0.108],
          [wide ? 0.333 : 0.074, 0.026, 0.086],
          n === 0 && row === 0 ? coral : ivory,
          0.01,
        )
      }
    }
    ball(fixed, [0.419, 1.089, 0.396], [0.108, 0.071, 0.165], ivory)
    const screen = group(fixed, 0.87, 1.505, 0.797)
    screen.rotation.y = -0.45
    box(screen, [0, -0.33, 0], [0.099, 0.275, 0.103], ink, 0.033)
    box(screen, [0, -0.443, 0], [0.512, 0.064, 0.36], ink, 0.028)
    box(screen, [0, 0, 0], [1.013, 0.713, 0.139], ink, 0.067)
    box(screen, [0, 0, 0.068], [0.914, 0.594, 0.029], '!#223859', 0.014)
    for (let j = 0; j < 3; j++)
      ball(
        screen,
        [-0.39 + j * 0.066, 0.228, 0.091],
        [0.02, 0.02, 0.012],
        ['!#ff7168', '!#ffcd73', '!#73e2c6'][j],
      )
    const bars = Array.from({ length: 4 }, (_, j) =>
      box(g, [0.817, 1.635 - 0.089 * j, 0.878], [0.562, 0.031, 0.018], j === 1 ? '!#ffbd76' : '!#6ce3d7', 0.009),
    )
    for (const bar of bars) bar.rotation.y = -0.45
    if (i % 2 === 0) plant(fixed, -1.218, 1.022, 0.89, 0.57)
    else {
      const mug = group(fixed, -1.196, 1.024, 0.851)
      tube(mug, [0, 0.144, 0], 0.142, 0.268, coral)
      ring(mug, [0.127, 0.149, 0], 0.092, 0.025, coral)
      tube(mug, [0, 0.279, 0], 0.126, 0.01, '#8b4f39')
      shade(mug, [0, 0.004, 0], 0.277, 0.261)
    }
    k.batch(fixed)
    const traveler = group(g)
    const builtIn = group(traveler)
    const move = character(k, builtIn, a)
    let rig: Awaited<ReturnType<typeof parseRig>> | undefined
    let lastTime: number | undefined
    if (a.mesh) {
      let cancelled = false
      callbacks.push(() => {
        cancelled = true
        rig?.dispose()
      })
      void parseRig(a.mesh.bytes).then(
        (model) => {
          if (cancelled) {
            model.dispose()
            return
          }
          rig = model
          traveler.add(model.root)
          builtIn.visible = false
          chair.visible = rig.seated
          redraw()
        },
        () => {
          if (!cancelled) failed()
        },
      )
    }
    const alert = group(g, 0.794, 2.347, 0.073)
    ball(alert, [0, 0, 0], [0.201, 0.201, 0.201], '!#ffac36')
    box(alert, [0, 0.042, 0.198], [0.042, 0.119, 0.019], ink)
    box(alert, [0, -0.082, 0.198], [0.044, 0.046, 0.019], ink)
    const unread = group(g, 0.812, 2.347, 0.073)
    box(unread, [0, 0, 0], [0.464, 0.322, 0.076], '!#5bd0ff', 0.036)
    stroke(
      unread,
      [
        [-0.201, 0.11, 0.048],
        [0, -0.047, 0.048],
        [0.201, 0.11, 0.048],
      ],
      0.02,
      ink,
    )
    animate.push((actor, t, selected, focus, pose) => {
      const { x: px, z: pz, standing, settled } = pose
      const ground =
        standing *
        (0.049 + 0.071 * (1 - T.MathUtils.smoothstep(Math.max(Math.abs(px), Math.abs(pz)), 1.48, 1.89)))
      traveler.position.set(px, ground, pz)
      traveler.rotation.y = pose.yaw
      chair.position.z = pose.chair
      if (rig) {
        rig.update(pose, lastTime === undefined ? 0 : Math.max(0, t - lastTime))
        lastTime = t
      } else move(actor, t, selected, focus, pose)
      active.visible = selected && settled
      anchors.get(actor.id)!.set(x + px, ground + 0.78 + 0.434 * standing, z + pz)
      alert.position.x = unread.position.x = px + (0.99 - 0.28 * standing)
      alert.position.z = unread.position.z = pz + 0.61 - 0.58 * standing
      alert.visible = actor.state === 'seatApproval' || actor.state === 'resetting'
      unread.visible = actor.state === 'seatUnread'
      alert.position.y = unread.position.y = 2.354 + standing * 0.62 + 0.064 * Math.sin(t * 3)
      bars.forEach((bar, j) => {
        bar.scale.x = settled ? 0.32 + ((t * 0.94 + j * 0.266) % 1) * 0.734 : 0.34 + j * 0.156
        const dx = -0.313 + 0.274 * bar.scale.x
        bar.position.x = 0.87 + Math.cos(0.45) * dx - Math.sin(0.45) * 0.096
        bar.position.z = 0.797 + Math.sin(0.45) * dx + Math.cos(0.45) * 0.096
      })
    })
  }
  k.batch(room)
  const places = stations.map((g) => g.position)
  const burst = group(scene)
  const sparks = Array.from({ length: 9 }, (_, i) =>
    ball(burst, [0, 0, 0], [0.044, 0.091, 0.047], i % 2 ? '!#ffc448' : '!#fff1aa'),
  )

  const couriers = Array.from({ length: 6 }, () => {
    const letter = group(scene)
    box(letter, [0, 0, 0], [0.45, 0.304, 0.083], '!#ffdf86', 0.039)
    stroke(
      letter,
      [
        [-0.19, 0.104, 0.049],
        [0, -0.054, 0.049],
        [0.19, 0.104, 0.049],
      ],
      0.02,
      rim,
    )
    return letter
  })
  return {
    w,
    d,
    anchors,
    poses,
    span,
    depth: d + deck + gallery,
    relay,
    stations,
    room,
    update(state: View, t: number, focus: boolean, dt: number, paused: boolean) {
      const goals = stops(places.slice(0, state.actors.length), span, d, t)
      relay.plan(state.actors, places, goals, poses, dt, paused)
      const pair = relay.pair
      const beat = choreography(pair?.elapsed ?? -1).beatTime
      burst.visible =
        beat >= 0 && beat < 0.38 && (!focus || state.selected === pair?.left || state.selected === pair?.right)
      if (pair && burst.visible) {
        burst.position.set(pair.center.x, 2.49, pair.center.z + 0.31)
        sparks.forEach((star, i) => {
          const angle = (2 * Math.PI * i) / sparks.length
          const r = 0.17 + beat * 1.59
          star.position.set(Math.sin(angle) * r, Math.cos(angle) * r - beat * beat * 1.23, 0.17)
          star.rotation.z = -angle
          star.scale.set(0.043, 0.106, 0.045).multiplyScalar(1 - beat / 0.38)
        })
      }
      stations.forEach((g, i) => {
        g.visible = true
        const actor = state.actors[i]
        if (!actor) return
        const pose = pathFor(paths, actor).step(actor.state, dt, paused, goals[i])
        poses.set(actor.id, pose)
        animate[i](actor, t + (actor.skin % 19) * 0.72, state.selected === actor.id, focus, pose)
      })
      const edges = state.links.filter((e) => anchors.has(e.from) && anchors.has(e.to))
      couriers.forEach((m, i) => {
        const e = edges[i]
        m.visible = !!e && !focus
        if (!e || focus) return
        const u = (t * 0.29 + i * 0.31) % 1
        m.position.copy(anchors.get(e.from)!).lerp(anchors.get(e.to)!, u)
        m.position.z += 0.19
        m.position.y = 3.81 + 0.76 * Math.sin(Math.PI * u)
        m.rotation.z = 0.14 * Math.sin(t * 5)
      })
    },
    dispose() {
      callbacks.forEach((dispose) => dispose())
      k.dispose()
      scene.clear()
    },
  }
}
