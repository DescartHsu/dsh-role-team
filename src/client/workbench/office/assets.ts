import {
  inspectModel,
  maxModelBytes,
  maxParts,
  partLength,
  transferLength,
  type MotionClip,
} from '../../../shared/office-model.js'
import type { Ui } from '../../ui.js'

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
    for (let j = i; j < end; j += 8192)
      raw += String.fromCharCode(...bytes.subarray(j, Math.min(end, j + 8192)))
    parts.push(btoa(raw))
  }
  return parts
}

export class ModelUploadError extends Error {}

export async function stageMesh(
  call: Ui['call'],
  desk: { runId: string; seatId: string },
  mesh: MeshFile,
  progress: (percent: number) => void,
) {
  const encoded = encodeModel(mesh.bytes).join('')
  let ticket: string | undefined
  progress(0)
  for (let offset = 0; offset < encoded.length; offset += transferLength) {
    const request = {
      ...desk,
      ticket,
      transfer: mesh.revision,
      part: offset / transferLength,
      data: encoded.slice(offset, offset + transferLength),
    }
    try {
      ticket = await readAsset(() => call('stageOfficeModel', request))
    } catch {
      throw new ModelUploadError()
    }
    progress(Math.floor((100 * (offset + request.data.length)) / encoded.length))
  }
  if (!ticket) throw new ModelUploadError()
  return ticket
}

export function readMesh(
  call: Ui['call'],
  runId: string,
  ref: AssetRef & { parts: number },
  signal?: AbortSignal,
) {
  let sliced = false
  return fetchMesh(
    ref,
    async (part) => {
      const request = { runId, seatId: ref.seatId, revision: ref.revision, part }
      // Keep the direct path fast. Fall back to smaller replies if a connection
      // rejects a full part, including for models saved by earlier versions.
      if (!sliced) {
        try {
          return await call('readOfficePart', request)
        } catch {
          sliced = true
        }
      }
      let data = ''
      for (let slice = 0; slice * transferLength < partLength; slice++) {
        signal?.throwIfAborted()
        const chunk = await call('readOfficePart', { ...request, slice })
        if (chunk === null) return null
        data += chunk
        if (chunk.length < transferLength) break
      }
      return data
    },
    signal,
  )
}
export type AssetIssue = 'read' | 'missing' | 'invalid'
export type AssetRef = { seatId: string; revision: string }
export type Asset<T> = { revision: string } & (
  | { data: T; issue?: never }
  | { data?: never; issue: AssetIssue }
)

class AssetError extends Error {
  constructor(readonly issue: AssetIssue) {
    super(issue)
  }
}

// Retry the failed request, not an entire multi-part model. A null response
// means the host cannot find this revision or part, distinct from an RPC error.
export async function readAsset<T>(read: () => Promise<T | null>, signal?: AbortSignal): Promise<T> {
  let issue: AssetIssue = 'read'
  for (const delay of [0, 150, 350]) {
    if (delay && !signal?.aborted) await new Promise((resolve) => setTimeout(resolve, delay))
    signal?.throwIfAborted()
    let value: T | null
    try {
      value = await read()
    } catch {
      issue = 'read'
      continue
    }
    signal?.throwIfAborted()
    if (value != null) return value
    issue = 'missing'
  }
  throw new AssetError(issue)
}

// Keep the number of simultaneous transfers independent of floor size.
export async function loadAssets<R extends AssetRef, T>(
  refs: R[],
  read: (ref: R, signal: AbortSignal) => Promise<T>,
  previous: Map<string, Asset<T>> | undefined,
  signal: AbortSignal,
) {
  const results = new Map<string, Asset<T>>()
  let next = 0
  async function worker() {
    while (!signal.aborted && next < refs.length) {
      const ref = refs[next++]
      const { seatId, revision } = ref
      const cached = previous?.get(seatId)
      if (cached?.revision === revision && !cached.issue) {
        results.set(seatId, cached)
        continue
      }
      try {
        const data = await read(ref, signal)
        if (!signal.aborted) results.set(seatId, { revision, data })
      } catch (error) {
        if (!signal.aborted)
          results.set(seatId, { revision, issue: error instanceof AssetError ? error.issue : 'read' })
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, refs.length) }, worker))
  return results
}

export async function fetchMesh(
  ref: { revision: string; parts: number },
  read: (part: number) => Promise<string | null>,
  signal?: AbortSignal,
): Promise<MeshFile> {
  if (!Number.isInteger(ref.parts) || ref.parts < 1 || ref.parts > maxParts) throw new AssetError('invalid')
  const chunks: string[] = []
  for (let part = 0; part < ref.parts; part++) {
    const text = await readAsset(() => read(part), signal)
    if (!text || (part < ref.parts - 1 && text.length < partLength)) throw new AssetError('missing')
    if (text.length > partLength) throw new AssetError('invalid')
    chunks.push(text)
  }
  try {
    const raw = atob(chunks.join(''))
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return { revision: ref.revision, bytes, clips: inspectModel(bytes) }
  } catch {
    throw new AssetError('invalid')
  }
}
