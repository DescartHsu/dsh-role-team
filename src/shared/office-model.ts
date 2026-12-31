// Only self-contained GLB 2 models. Nothing in an imported file should cause
// a network request. Keep these limits shared between the renderer and host.
export const maxModelBytes = 8 * 1024 * 1024
export const partLength = 256 * 1024
export const maxParts = Math.ceil((Math.ceil(maxModelBytes / 3) * 4) / partLength)
// Keep the on-disk layout and backup format independent of the RPC payload.
// Leave room for the request envelope on connections with small frames.
export const transferLength = 56 * 1024
export const maxTransfers = Math.ceil((Math.ceil(maxModelBytes / 3) * 4) / transferLength)
export const greetings = ['highFive', 'wave', 'handshake', 'nod'] as const
export type Greeting = (typeof greetings)[number]
export type MotionClip = 'idle' | 'walk' | 'sit' | Greeting
export function clipKind(name: string): MotionClip | undefined {
  if (/hand[ _-]*shake|shak(?:e|ing)[ _-]*hands|握手/i.test(name)) return 'handshake'
  if (/high[ _-]*five|击掌/i.test(name)) return 'highFive'
  if (/wav(?:e|ing)|挥手|招手/i.test(name)) return 'wave'
  if (/nod(?:ding)?(?:$|[ _.|-])|点头/i.test(name)) return 'nod'
  if (/sitting|seated|typing|sit(?:$|[ _.|-])|desk|work|坐|打字/i.test(name)) return 'sit'
  if (/walk|stride|步行|走路|行走/i.test(name)) return 'walk'
  if (/idle|standing|breathing|stand$|待机|站立/i.test(name)) return 'idle'
}
type Header = {
  asset: { version: string }
  buffers: { byteLength: number }[]
  bufferViews: { buffer: number; byteOffset?: number; byteLength: number }[]
  accessors: { bufferView: number; count: number; sparse?: unknown }[]
  nodes: { children?: number[]; mesh?: number }[]
  images?: { mimeType: string; bufferView: number }[]
  meshes: { primitives: { attributes: { POSITION: number }; indices?: number; targets?: unknown[] }[] }[]
  animations?: { name?: string; channels: unknown[] }[]
  extensionsRequired?: string[]
  scenes: { nodes?: number[] }[]
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('Invalid or unsupported GLB')
}
export function inspectModel(bytes: Uint8Array) {
  check(bytes.byteLength >= 32 && bytes.byteLength <= maxModelBytes)
  const bin = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const word = (n: number) => bin.getUint32(n, true)
  check(word(0) === 0x46546c67 && word(4) === 2 && word(8) === bytes.byteLength && word(16) === 0x4e4f534a)
  const end = 20 + word(12)
  check(
    end % 4 === 0 &&
      end <= 2 * 1024 * 1024 &&
      end + 8 < bytes.byteLength &&
      word(end + 4) === 0x004e4942 &&
      end + 8 + word(end) === bytes.byteLength,
  )
  const json = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(20, end))
  const doc = JSON.parse(json, (key, v) => {
    check(!['uri', 'url', '__proto__', 'constructor', 'prototype'].includes(key))
    if (key === 'extensions')
      check(
        Object.keys(v).every((k) =>
          [
            'KHR_materials_unlit',
            'KHR_texture_transform',
            'KHR_materials_emissive_strength',
            'KHR_materials_specular',
            'KHR_materials_ior',
          ].includes(k),
        ),
      )
    return v
  }) as Header
  check(doc.asset.version === '2.0' && doc.buffers.length === 1 && doc.buffers[0].byteLength <= word(end))
  check(
    doc.nodes.length <= 1024 &&
      doc.meshes.length > 0 &&
      doc.meshes.length <= 256 &&
      doc.scenes.length <= 16 &&
      doc.accessors.length <= 4096,
  )
  for (const v of doc.bufferViews) {
    const offset = v.byteOffset ?? 0
    check(
      v.buffer === 0 &&
        Number.isInteger(offset) &&
        offset >= 0 &&
        Number.isInteger(v.byteLength) &&
        v.byteLength > 0 &&
        offset + v.byteLength <= word(end),
    )
  }
  for (const a of doc.accessors)
    check(
      !a.sparse &&
        Number.isInteger(a.bufferView) &&
        doc.bufferViews[a.bufferView] &&
        Number.isInteger(a.count) &&
        a.count > 0 &&
        a.count <= 600000,
    )
  let pixelCount = 0
  for (const img of doc.images ?? []) {
    const v = doc.bufferViews[img.bufferView]
    check(v && v.byteLength >= 24)
    const start = end + 8 + (v.byteOffset ?? 0)
    let w = 0,
      h = 0
    if (img.mimeType === 'image/png') {
      check(bin.getUint32(start) === 0x89504e47)
      w = bin.getUint32(start + 16)
      h = bin.getUint32(start + 20)
    } else {
      check(img.mimeType === 'image/jpeg' && bin.getUint16(start) === 0xffd8)
      for (let i = start + 2; i + 9 < start + v.byteLength; ) {
        if (bin.getUint8(i) !== 255) break
        const kind = bin.getUint8(i + 1)
        if ([192, 193, 194].includes(kind)) {
          h = bin.getUint16(i + 5)
          w = bin.getUint16(i + 7)
          break
        }
        i += 2 + bin.getUint16(i + 2)
      }
    }
    pixelCount += w * h
    check(w && h && w <= 4096 && h <= 4096 && pixelCount <= 16777216)
  }
  const seen = new Set<number>()
  let vertices = 0,
    draws = 0
  function visit(n: number, depth: number) {
    check(depth < 80 && !seen.has(n) && Number.isInteger(n) && doc.nodes[n])
    seen.add(n)
    const node = doc.nodes[n]
    if (node.mesh !== undefined)
      for (const p of doc.meshes[node.mesh].primitives) {
        const v = doc.accessors[p.attributes.POSITION].count
        vertices += (p.indices !== undefined ? doc.accessors[p.indices].count : v) + v * (p.targets?.length ?? 0)
        check(++draws <= 256 && vertices <= 1500000)
      }
    for (const child of node.children ?? []) visit(child, depth + 1)
  }
  for (const scene of doc.scenes) {
    seen.clear()
    for (const n of scene.nodes ?? []) visit(n, 0)
  }
  check(draws > 0)
  const clips = new Set<MotionClip>()
  check((doc.animations?.length ?? 0) <= 80)
  for (const a of doc.animations ?? []) {
    check(a.channels.length <= 1024)
    const kind = clipKind(a.name ?? '')
    if (kind) clips.add(kind)
  }
  return [...clips]
}
