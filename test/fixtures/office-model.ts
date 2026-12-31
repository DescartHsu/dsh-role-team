// A triangle with enough aligned padding to exercise multi-part transfers.
export function sampleGlb(extra: Record<string, unknown> = {}) {
  const n = 210000
  const json = JSON.stringify({
    asset: { version: '2.0' },
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: n }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, type: 'VEC3', count: 3, min: [0, 0, 0], max: [1, 1, 0] }],
    ...extra,
  })
  const len = Math.ceil(json.length / 4) * 4
  const bytes = Buffer.alloc(28 + len + n)
  ;[0x46546c67, 2, bytes.length, len, 0x4e4f534a].forEach((v, i) => bytes.writeUInt32LE(v, i * 4))
  bytes.write(json.padEnd(len), 20)
  bytes.writeUInt32LE(n, 20 + len)
  bytes.writeUInt32LE(0x004e4942, 24 + len)
  bytes.writeFloatLE(1, 28 + len + 12)
  bytes.writeFloatLE(1, 28 + len + 28)
  return bytes
}
