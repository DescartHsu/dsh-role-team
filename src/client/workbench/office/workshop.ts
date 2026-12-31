import * as T from 'three'
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js'

export type XYZ = [number, number, number]
export type Paint = string | T.Material
export const ink = '#253654'
export const ivory = '#fff6e6'
export const brass = '#dc9351'
export const aqua = '#61e8ce'
export const coral = '#ef7965'
export type Workshop = ReturnType<typeof workshop>

// One cache per mounted office. No remote textures or other renderer globals.
export function workshop(distant = false) {
  const shapes = new Map<string, T.BufferGeometry>()
  const paints = new Map<string, T.Material>()
  const textures = new Set<T.Texture>()
  const materials = new Set<T.Material>()
  const instances: T.InstancedMesh[] = []
  function texture<Tex extends T.Texture>(tex: Tex) {
    textures.add(tex)
    tex.colorSpace = T.SRGBColorSpace
    return tex
  }
  const group = (p: T.Object3D, x = 0, y = 0, z = 0) => {
    const obj = new T.Group()
    p.add(obj)
    obj.position.set(x, y, z)
    return obj
  }
  function paint(col: Paint) {
    if (typeof col !== 'string') {
      materials.add(col)
      return col
    }
    if (!paints.has(col))
      paints.set(
        col,
        col.startsWith('!')
          ? new T.MeshBasicMaterial({ color: col.slice(1) })
          : new T.MeshStandardMaterial({
              color: col,
              roughness: 0.63,
              metalness: col === brass ? 0.22 : 0.015,
            }),
      )
    return paints.get(col)!
  }
  function mesh(p: T.Object3D, pos: XYZ, col: Paint, key: string, build: () => T.BufferGeometry) {
    if (!shapes.has(key)) shapes.set(key, build())
    const m = new T.Mesh(shapes.get(key), paint(col))
    m.position.set(...pos)
    m.castShadow = m.receiveShadow = m.material instanceof T.MeshStandardMaterial
    p.add(m)
    return m
  }
  const box = (p: T.Object3D, pos: XYZ, d: XYZ, col: Paint, r = 0) => {
    if (!r) {
      const m = mesh(p, pos, col, 'cube', () => new T.BoxGeometry())
      m.scale.set(...d)
      return m
    }
    return mesh(
      p,
      pos,
      col,
      'b' + [...d, r],
      () => new RoundedBoxGeometry(...d, !distant && r > 0.09 ? 3 : 1, r),
    )
  }
  const ball = (p: T.Object3D, pos: XYZ, d: XYZ, col: Paint) => {
    const quality = Math.max(...d) > 0.35 ? (distant ? 21 : 36) : distant ? 12 : 18
    const m = mesh(p, pos, col, 's' + quality, () => new T.SphereGeometry(1, quality, (quality * 2) / 3))
    m.scale.set(...d)
    return m
  }
  const tube = (p: T.Object3D, pos: XYZ, r: number, h: number, col: Paint, bottom = r) => {
    const ratio = r / bottom
    const m = mesh(p, pos, col, 't' + ratio, () => new T.CylinderGeometry(ratio, 1, 1, distant ? 16 : 32))
    m.scale.set(bottom, h, bottom)
    return m
  }
  const ring = (p: T.Object3D, pos: XYZ, r: number, thickness: number, col: Paint, angle = Math.PI * 2) =>
    mesh(p, pos, col, 'r' + [r, thickness, angle], () => new T.TorusGeometry(r, thickness, 10, 40, angle))
  const stroke = (p: T.Object3D, pts: XYZ[], r: number, col: Paint) =>
    mesh(
      p,
      [0, 0, 0],
      col,
      'c' + [...pts, r],
      () => new T.TubeGeometry(new T.CatmullRomCurve3(pts.map((v) => new T.Vector3(...v))), 16, r, 9),
    )
  // Soft contact shadows keep small props grounded, also when shadow maps are off.
  const disk = document.createElement('canvas')
  disk.width = disk.height = 128
  const ctx = disk.getContext('2d')!
  const gradient = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  gradient.addColorStop(0, '#20132994')
  gradient.addColorStop(0.55, '#25183451')
  gradient.addColorStop(1, '#26143300')
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, 128, 128)
  const shadow = new T.MeshBasicMaterial({
    map: texture(new T.CanvasTexture(disk)),
    transparent: true,
    depthWrite: false,
  })
  const shade = (p: T.Object3D, pos: XYZ, w: number, d: number) => {
    const m = mesh(p, pos, shadow, 'plane', () => new T.PlaneGeometry(2, 2))
    m.rotation.x = -Math.PI / 2
    m.scale.set(w, d, 1)
    return m
  }
  function plant(p: T.Object3D, x: number, y: number, z: number, s: number, tint = ivory) {
    const g = group(p, x, y, z)
    g.scale.setScalar(s)
    shade(g, [0, 0.006, 0], 0.51, 0.46)
    tube(g, [0, 0.2, 0], 0.26, 0.39, tint, 0.195)
    tube(g, [0, 0.38, 0], 0.27, 0.046, tint)
    tube(g, [0, 0.399, 0], 0.237, 0.014, '#785451')
    for (let i = 0; i < 10; i++) {
      const b = group(g)
      b.rotation.y = i * 2.4
      const t = 0.3 + (0.82 * (i % 5)) / 5
      const a = ball(
        b,
        [0, 0.65 + (1 - t) * 0.18, t * 0.23],
        [0.118, 0.35, 0.067],
        ['#23897d', '#5fbf89', '#34886d', '#8cc762'][i % 4],
      )
      a.rotation.x = t
    }
  }
  // Collapse repeated static props into instanced draw calls. Moving joints stay separate.
  function batch(root: T.Group) {
    root.updateMatrixWorld(true)
    const inverse = root.matrixWorld.clone().invert()
    const groups = new Map<T.BufferGeometry, T.Mesh[]>()
    root.traverse((o) => {
      if (
        !(o instanceof T.Mesh) ||
        !(o.material instanceof T.MeshStandardMaterial) ||
        o.material.transparent ||
        o.material.metalness > 0.1
      )
        return
      if (!groups.has(o.geometry)) groups.set(o.geometry, [])
      groups.get(o.geometry)!.push(o)
    })
    for (const [geometry, entries] of groups) {
      if (entries.length < 3) continue
      const batch = new T.InstancedMesh(geometry, paint('#ffffff'), entries.length)
      entries.forEach((m, i) => {
        batch.setMatrixAt(i, new T.Matrix4().multiplyMatrices(inverse, m.matrixWorld))
        batch.setColorAt(i, (m.material as T.MeshStandardMaterial).color)
        m.removeFromParent()
      })
      batch.castShadow = batch.receiveShadow = true
      instances.push(batch)
      root.add(batch)
    }
  }
  return {
    mesh,
    group,
    texture,
    box,
    ball,
    tube,
    ring,
    stroke,
    shade,
    plant,
    batch,
    dispose() {
      instances.forEach((m) => m.dispose())
      shapes.forEach((g) => g.dispose())
      paints.forEach((m) => m.dispose())
      materials.forEach((m) => m.dispose())
      textures.forEach((t) => t.dispose())
    },
  }
}
