import { inspectModel, maxModelBytes, partLength, type MotionClip } from '../../../shared/office-model.js'

export type MeshFile = { revision: string; bytes: Uint8Array; clips: MotionClip[] }
export async function fromFile(file: File): Promise<MeshFile> {
  if (!/\.glb$/i.test(file.name) || file.size > maxModelBytes) throw Error('GLB expected')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const clips = inspectModel(bytes)
  const { parseRig } = await import('./rig.js')
  const test = await parseRig(bytes)
  test.dispose()
  return { revision: 'preview-' + crypto.getRandomValues(new Uint32Array(3)).join('-'), bytes, clips }
}
export function encodeModel(bytes: Uint8Array) {
  const parts: string[] = []
  const size = (partLength * 3) / 4
  for (let i = 0; i < bytes.length; i += size) {
    let raw = ''
    const end = Math.min(i + size, bytes.length)
    for (let j = i; j < end; j += 8192) raw += String.fromCharCode(...bytes.subarray(j, Math.min(end, j + 8192)))
    parts.push(btoa(raw))
  }
  return parts
}
export async function fetchMesh(
  ref: { revision: string; parts: number },
  read: (part: number) => Promise<string | null>,
): Promise<MeshFile> {
  const chunks: string[] = []
  for (let part = 0; part < ref.parts; part++) {
    const text = await read(part)
    if (!text) throw Error('Missing model part')
    chunks.push(text)
  }
  const raw = atob(chunks.join(''))
  const bytes = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
  return { revision: ref.revision, bytes, clips: inspectModel(bytes) }
}
