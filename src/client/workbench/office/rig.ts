import * as T from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { clipKind, inspectModel, type MotionClip } from '../../../shared/office-model.js'
import { choreography, greetingDuration } from './relay.js'
import type { Pose } from './commute.js'
export async function parseRig(bytes: Uint8Array) {
  inspectModel(bytes)
  const manager = new T.LoadingManager()
  manager.setURLModifier((url) => {
    if (!url.startsWith('blob:')) throw Error('External content disabled')
    return url
  })
  const loader = new GLTFLoader(manager)
  const gltf = await loader.parseAsync(bytes.slice().buffer, '')
  const root = new T.Group()
  const body = gltf.scene
  const box = new T.Box3().setFromObject(body, true)
  const size = box.getSize(new T.Vector3())
  const center = box.getCenter(new T.Vector3())
  const mixer = new T.AnimationMixer(body)
  const actions = new Map<MotionClip, T.AnimationAction>()
  let active: T.AnimationAction | undefined
  const dispose = () => {
    mixer.stopAllAction()
    mixer.uncacheRoot(body)
    const textures = new Set<T.Texture>()
    const materials = new Set<T.Material>()
    const skeletons = new Set<T.Skeleton>()
    for (const scene of gltf.scenes)
      scene.traverse((node) => {
        if (node instanceof T.SkinnedMesh) skeletons.add(node.skeleton)
        if (!(node instanceof T.Mesh)) return
        node.geometry.dispose()
        for (const mat of Array.isArray(node.material) ? node.material : [node.material]) materials.add(mat)
      })
    skeletons.forEach((s) => s.dispose())
    materials.forEach((m) => {
      for (const value of Object.values(m)) if (value instanceof T.Texture) textures.add(value)
      m.dispose()
    })
    textures.forEach((t) => {
      t.dispose()
      t.image?.close?.()
    })
    root.removeFromParent()
  }
  if (
    !Number.isFinite(size.length()) ||
    !Number.isFinite(center.length()) ||
    size.y < 0.0001 ||
    size.y > 10000
  ) {
    dispose()
    throw Error('Empty GLB')
  }
  const scale = Math.min(3.41 / size.y, 2.25 / size.x, 1.56 / size.z)
  root.scale.setScalar(scale)
  const adjust = new T.Group()
  adjust.position.set(-center.x, -box.min.y, -center.z)
  adjust.add(body)
  root.add(adjust)
  body.traverse((o) => {
    if (o instanceof T.Mesh) o.castShadow = o.receiveShadow = true
  })
  for (const clip of gltf.animations) {
    const kind = clipKind(clip.name)
    if (!kind || actions.has(kind) || !(clip.duration > 0)) continue
    // Walk in place. The office controls floor position, including reversals.
    for (const track of clip.tracks)
      if (track.name.endsWith('.position') && track.getValueSize() === 3) {
        const values = track.values
        const n = values.length - 3
        if (n > 0 && kind === 'walk')
          for (const lane of [0, 2]) {
            const drift = values[n + lane] - values[lane]
            for (let i = 0; i <= n; i += 3) values[i + lane] -= drift * (i / n)
          }
      }
    actions.set(kind, mixer.clipAction(clip))
  }
  return {
    root,
    dispose,
    seated: actions.has('sit'),
    update(p: Pose, dt: number) {
      const greeting = p.beat >= 0 ? p.greeting : undefined
      const gesture = greeting && (actions.get(greeting) ?? actions.get('nod'))
      const key: MotionClip = p.walk > 0.12 ? 'walk' : p.away < 0.46 ? 'sit' : 'idle'
      const next = gesture ?? actions.get(key) ?? actions.get('idle')
      if (next !== active) {
        if (dt === 0) {
          mixer.stopAllAction()
          next?.reset().play()
        } else {
          active?.fadeOut(0.16)
          next?.reset().fadeIn(0.16).play()
        }
        active = next
      }
      // Sample a single greeting on the pair clock, including when the user
      // enters close-up or pauses halfway through a handshake.
      if (gesture) {
        gesture.paused = true
        gesture.time = gesture.getClip().duration * Math.min(1, p.beat / greetingDuration)
      }
      root.rotation.x = greeting && !gesture ? 0.113 * choreography(p.beat, 'nod', p.side).nod : 0
      mixer.update(dt)
      if (!actions.has('walk')) {
        root.rotation.z = p.walk * 0.063 * Math.sin(p.stride)
        root.position.y = p.walk * 0.098 * Math.abs(Math.sin(p.stride))
      }
    },
  }
}
