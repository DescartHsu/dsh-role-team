import * as T from 'three'
import { aqua, ink, ivory, brass, type Workshop } from './workshop.js'
import { expression } from './expression.js'
import { styleHead } from './hair.js'
import type { Pose } from './commute.js'
import { choreography } from './relay.js'
import { preset } from './preset.js'
import type { Actor } from './sprites.js'

export type Animator = (actor: Actor, time: number, selected: boolean, close: boolean, pose: Pose) => void
export function character(k: Workshop, g: T.Group, a: Actor): Animator {
  const { group, box, ball, tube, ring, stroke, shade } = k
  const look = a.figure ?? preset(a.skin, a.cast)
  const { skin, kind, outfit } = look
  const human = kind === 'people'
  const dark = '#' + new T.Color(outfit).multiplyScalar(0.59).getHexString()
  const coat = '#' + new T.Color(outfit).lerp(new T.Color(ivory), 0.36).getHexString()
  const body = group(g, 0, 0.78, 0)
  const head = group(body, 0, 1.421, 0.055)
  let face: ReturnType<typeof expression> | undefined
  let locks: T.Group | undefined
  // Hoodie, contrasting collar and drawstrings.
  ball(body, [0, 0.345, -0.025], [0.447, 0.52, 0.295], outfit)
  tube(body, [0, 0.772, 0.04], 0.149, 0.368, skin, 0.173)
  ball(body, [0, 0.67, -0.133], [0.47, 0.183, 0.264], dark)
  ball(body, [0, 0.61, 0.183], [0.176, 0.164, 0.095], ivory)
  for (const side of [-1, 1]) {
    ball(body, [side * 0.219, 0.623, 0.115], [0.154, 0.272, 0.172], outfit).rotation.z = -side * 0.9
    stroke(
      body,
      [
        [side * 0.093, 0.55, 0.256],
        [side * 0.102, 0.455, 0.291],
        [side * 0.121, 0.289, 0.267],
      ],
      0.014,
      ivory,
    )
    ball(body, [side * 0.121, 0.289, 0.268], [0.024, 0.04, 0.024], brass)
  }
  const lids: T.Mesh[] = []
  if (human) {
    face = expression(k, head, look)
    locks = styleHead(k, head, look)
  } else {
    const bot = kind === 'robots'
    if (bot) {
      box(head, [0, 0, 0], [1.16, 0.966, 0.98], skin, 0.318)
      box(head, [0, -0.02, 0.31], [1.047, 0.693, 0.498], ink, 0.235)
      tube(head, [0, 0.554, 0], 0.03, 0.34, brass)
      ball(head, [0, 0.73, 0], [0.11, 0.11, 0.11], '!' + aqua)
    } else {
      ball(head, [0, 0, 0], [0.635, 0.54, 0.564], skin)
      ball(head, [0, -0.206, 0.488], [0.194, 0.152, 0.079], ivory)
      ball(head, [0, -0.148, 0.565], [0.058, 0.046, 0.032], '#aa6164')
    }
    for (const s of [-1, 1]) {
      if (bot) {
        tube(head, [s * 0.586, 0, 0], 0.197, 0.1, outfit).rotation.z = Math.PI / 2
      } else {
        tube(head, [s * 0.385, 0.428, 0], 0.025, 0.521, skin, 0.244).rotation.z = -s * 0.24
        tube(head, [s * 0.385, 0.428, 0.092], 0.008, 0.331, '#ef999a', 0.155).rotation.z = -s * 0.24
        ball(head, [s * 0.327, -0.161, 0.446], [0.079, 0.045, 0.038], '#ee9580')
      }
      const eye = group(head, s * 0.219, -0.045, bot ? 0.552 : 0.522)
      lids.push(ball(eye, [0, 0, 0], [0.062, 0.104, 0.038], bot ? '!' + aqua : ink))
      if (!bot) ball(eye, [0.016, 0.04, 0.035], [0.022, 0.022, 0.012], '!#fffefa')
    }
    stroke(
      head,
      [
        [-0.078, -0.232, 0.574],
        [0, -0.266, 0.579],
        [0.078, -0.232, 0.574],
      ],
      0.015,
      bot ? '!' + aqua : ink,
    )
  }
  const arms: T.Group[] = []
  const sleeves: T.Mesh[] = []
  const legs: T.Group[] = []
  const calves: T.Group[] = []
  const soles: T.Group[] = []
  const fingers: T.Mesh[] = []
  for (const s of [-1, 1]) {
    // Upper arm stays planted at the shoulder. The forearm pivots at the elbow.
    const upper = ball(body, [s * 0.435, 0.424, 0.106], [0.151, 0.324, 0.166], dark)
    sleeves.push(upper)
    const elbow = group(body, s * 0.469, 0.363, 0.238)
    arms.push(elbow)
    ball(elbow, [0, 0, 0.199], [0.147, 0.153, 0.34], outfit)
    tube(elbow, [0, 0, 0.437], 0.123, 0.085, coat).rotation.x = Math.PI / 2
    ball(elbow, [0, -0.013, 0.541], [0.113, 0.081, 0.14], skin)
    for (let n = -1; n <= 2; n++) {
      const finger = ball(
        elbow,
        [n * 0.044 - 0.022, -0.036, 0.658 - Math.abs(n - 0.35) * 0.021],
        [0.026, 0.037, 0.088],
        skin,
      )
      if (s < 0) fingers.push(finger)
    }
    ball(elbow, [-s * 0.087, -0.034, 0.546], [0.062, 0.046, 0.092], skin).rotation.y = -s * 0.33
    const hip = group(g, s * 0.193, 0.68, 0)
    legs.push(hip)
    ball(hip, [0, -0.246, 0], [0.168, 0.363, 0.168], ink)
    const knee = group(hip, 0, -0.528, 0)
    calves.push(knee)
    ball(knee, [0, 0, 0], [0.16, 0.16, 0.16], ink)
    tube(knee, [0, -0.226, 0], 0.152, 0.466, ink, 0.122)
    const shoe = group(knee, 0, -0.461, 0)
    soles.push(shoe)
    box(shoe, [0, 0, 0.064], [0.31, 0.206, 0.493], ivory, 0.091)
    box(shoe, [0, -0.079, 0.071], [0.317, 0.066, 0.507], dark, 0.032)
  }
  shade(g, [0, 0.01, 0.03], 0.608, 0.396)
  const cup = group(body, 0.427, 0.286, 0.635)
  tube(cup, [0, 0, 0], 0.128, 0.252, ivory, 0.109)
  tube(cup, [0, 0.13, 0], 0.115, 0.009, '#985330')
  ring(cup, [0.121, 0, 0], 0.072, 0.02, ivory)
  if (a.lead) {
    const crown = group(head, 0, 0.763, 0)
    crown.scale.setScalar(0.85)
    tube(crown, [0, 0, 0], 0.22, 0.113, '#ffb026', 0.179)
    ring(crown, [0, -0.04, 0], 0.191, 0.023, '#ffdc7f').rotation.x = Math.PI / 2
    for (let i = 0; i < 5; i++) {
      const t = (i * 2 * Math.PI) / 5
      tube(crown, [0.146 * Math.sin(t), 0.122, 0.145 * Math.cos(t)], 0.01, 0.166, '#ffc048', 0.098)
      ball(crown, [0.146 * Math.sin(t), 0.203, 0.145 * Math.cos(t)], [0.032, 0.032, 0.032], '#ffdd6e')
    }
  }
  let last = -1,
    active = 0,
    turn = 0,
    greetStart = -1
  return (agent, t, selected, close, pose) => {
    const working = pose.settled
    const { standing: up, walk, stride, away } = pose
    const step = Math.sin(stride) * walk
    const greeting = choreography(pose.beat, pose.greeting, pose.side)
    const { hop, bend, lift: reach, contact, nod, grasp, shake } = greeting
    const bounce = (1 - Math.cos(stride * 2)) * 0.028 * walk + hop - bend
    const sip = pose.resting && pose.cafe && agent.state === 'seatIdle'
    cup.visible = sip
    const drink = sip ? Math.pow(Math.max(0, Math.sin(t * 1.22)), 4) : 0
    cup.position.set(0.315 - 0.225 * drink, 0.364 + 0.486 * drink, 0.648 - 0.108 * drink)
    cup.rotation.x = -drink * 0.34
    legs.forEach((hip, i) => {
      const sign = i ? 1 : -1
      const lift = Math.max(0, -sign * Math.cos(stride)) * walk
      hip.position.y = 0.683 + 0.434 * up + bounce
      hip.rotation.x = (-(1 - up) * Math.PI) / 2 + up * (sign * step * 0.55 - 0.205 * lift)
      calves[i].rotation.x = ((1 - up) * Math.PI) / 2 + lift * 0.64
      hip.rotation.x -= bend * 3.86
      calves[i].rotation.x += bend * 7.72 + (sign === -pose.side ? hop * 2.77 : hop * 0.51)
      soles[i].rotation.x = -(hip.rotation.x + calves[i].rotation.x) * 0.83
    })
    const dt = last === -1 ? 1 : Math.min(0.25, t - last)
    last = t
    const attention = agent.state === 'seatApproval' || agent.state === 'seatUnread'
    if (selected && close) {
      if (greetStart < 0) greetStart = t
    } else greetStart = -1
    const elapsed = pose.side ? greeting.local : greetStart < 0 ? 10 : t - greetStart
    const wave = pose.side
      ? greeting.wave
      : human && walk < 0.3 && !sip
        ? T.MathUtils.smootherstep(elapsed, 0.09, 0.65) * (1 - T.MathUtils.smootherstep(elapsed, 1.56, 2.2))
        : 0
    const read = working && t % 8.3 < 6.55 && elapsed > 2.32
    active += ((read ? 1 : 0) - active) * (1 - Math.exp(-dt * 5))
    turn += (((selected && close) || attention ? 1 : 0) - turn) * (1 - Math.exp(-dt * 3.8))
    const breath = Math.sin(t * 2.23)
    const phase = t % 4.87
    const blink = Math.max(0, 1 - Math.abs(phase - 0.14) / 0.124, 1 - Math.abs(phase - 3.24) / 0.111)
    const lookUp = (1 - active) * turn
    body.position.y = 0.78 + 0.431 * up + bounce + 0.014 * breath
    body.rotation.y = 0.102 * step
    body.rotation.z = 0.034 * step - 0.067 * reach * pose.side
    body.rotation.x = 0.234 * Math.sin(up * Math.PI) + 0.022 + 0.039 * active + 0.014 * Math.sin(t * 1.38)
    body.rotation.x += 0.18 * nod + 0.085 * grasp
    head.rotation.order = 'YXZ'
    head.rotation.y =
      up * 0.141 * Math.cos(t * 0.73) +
      0.262 * active +
      0.129 * Math.sin(t * 1.05) * (1 - 0.76 * active) -
      0.124 * lookUp
    head.rotation.x =
      (close ? -0.15 : -0.319) +
      0.195 * active +
      0.033 * Math.sin(t * 2.39) +
      0.036 * Math.sin(t * 1.37) +
      wave * 0.055 * Math.sin(6 * elapsed) -
      drink * 0.113
    head.rotation.z = 0.065 * Math.sin(t * 0.91) + lookUp * 0.086
    if (pose.side) {
      head.rotation.y = pose.side * (0.13 + 0.092 * reach)
      head.rotation.x = -0.036 - 0.053 * contact + bend + 0.32 * nod - 0.06 * shake
      head.rotation.z = -pose.side * (0.074 + 0.106 * contact + 0.089 * wave)
    }
    if (locks) {
      locks.rotation.z = -head.rotation.z * 0.52
      locks.rotation.x = 0.048 * breath + hop * 0.473 - bend - 0.11 * nod
    }
    face?.(
      Math.round(blink * 4) / 4,
      active > 0.6 ? 11 : Math.sin(t * 1.23) > 0.7 ? -8 : 0,
      lookUp > 0.5 || reach + nod + grasp + wave > 0.49 ? 32 : 8,
    )
    lids.forEach((e) => {
      e.scale.y = 0.104 - 0.088 * blink
    })
    fingers.forEach((p, j) => {
      p.position.x = (j - 1.5) * (0.044 + wave * 0.017 - 0.006 * grasp)
      p.rotation.x = grasp * 0.71
      p.rotation.y = (j - 1.5) * wave * 0.143
    })
    arms.forEach((elbow, i) => {
      const tap = Math.sin(t * 12 + i * Math.PI)
      const lift = i === 0 ? wave : 0
      const holding = i === 1 && sip
      const lowered = holding ? 0 : away * (1 - lift)
      elbow.rotation.order = 'ZXY'
      elbow.rotation.x = T.MathUtils.lerp(
        -0.195 + 0.052 * active * tap - 0.017 * breath + 0.046 * active,
        -1.37,
        lift,
      )
      elbow.rotation.y = (1 - lift) * ((i ? -0.375 : 0.375) + 0.052 * active * Math.sin(t * 4.42 + i))
      elbow.rotation.z = 0.065 * Math.sin(t * 1.61 + i) + lift * (0.412 + 0.34 * Math.sin(10 * elapsed))
      elbow.position.y = 0.363 + lift * 0.147
      elbow.position.x = (i ? 0.469 : -0.469) - lift * 0.119
      elbow.position.y -= 0.167 * lowered
      elbow.position.z = 0.238 - 0.168 * lowered
      elbow.rotation.x = T.MathUtils.lerp(elbow.rotation.x, 1.397 + (i ? -1 : 1) * 0.424 * step, lowered)
      elbow.rotation.y *= 1 - 0.72 * lowered
      if (holding) {
        elbow.rotation.x = 0.035 - 0.827 * drink
        elbow.rotation.y = -0.3 - drink * 0.326
        elbow.position.y = 0.335 + 0.109 * drink
        elbow.position.x = 0.516 - 0.17 * drink
      }
      const side = i ? 1 : -1
      if (i === 0 && grasp > 0) {
        // Both right hands follow the same world-space height, independent of
        // breathing and the two characters' opposite facing directions.
        const inverse = body.quaternion
          .clone()
          .invert()
          .multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 1, 0), -pose.yaw))
        const palm = new T.Vector3(
          pose.side * 0.92,
          1.54 + 0.106 * shake - body.position.y,
          pose.side * 0.064,
        ).applyQuaternion(inverse)
        const direction = new T.Vector3(pose.side, 0.16 + shake * 0.12, -pose.side * 0.41)
          .normalize()
          .applyQuaternion(inverse)
        elbow.position.lerp(palm.addScaledVector(direction, -0.56), grasp)
        const wrist = new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), direction)
        wrist.multiply(new T.Quaternion().setFromAxisAngle(new T.Vector3(0, 0, 1), -1.34))
        elbow.quaternion.slerp(wrist, grasp)
      } else if (pose.side === side && reach > 0) {
        // Both palms aim at the same point in world space, compensating for
        // the facing angle, lean and independent breathing of each actor.
        const target = new T.Vector3(side * 0.851, 2.24, 0.17).applyAxisAngle(
          new T.Vector3(0, 1, 0),
          -pose.yaw,
        )
        // Give the fingertips room to turn upright before contact.
        target.x -= side * 0.59 * Math.sin(Math.PI * reach)
        target.y -= body.position.y - bounce
        target.applyQuaternion(body.quaternion.clone().invert())
        const direction = new T.Vector3(side * 0.079, 0.973, 0.223).normalize()
        elbow.position.lerp(target.addScaledVector(direction, -0.557), reach)
        elbow.quaternion.slerp(
          new T.Quaternion().setFromUnitVectors(new T.Vector3(0, 0, 1), direction),
          reach,
        )
      }
      const shoulder = new T.Vector3(side * 0.355, 0.626, 0)
      const upper = sleeves[i]
      upper.position.copy(shoulder).lerp(elbow.position, 0.5)
      upper.scale.y = shoulder.distanceTo(elbow.position) / 2 + 0.135
      upper.quaternion.setFromUnitVectors(
        new T.Vector3(0, 1, 0),
        elbow.position.clone().sub(shoulder).normalize(),
      )
    })
  }
}
