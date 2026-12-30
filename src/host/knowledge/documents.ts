import { Worker } from 'node:worker_threads'

export type Section = { location: string; body: string }
export const maxBytes = 24 * 1024 * 1024
export function extractDocument(bytes: Uint8Array, pdf: boolean, signal: AbortSignal) {
  signal.throwIfAborted()
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(45000)])
  const file = import.meta.url.endsWith('.ts') ? './extract.ts' : './extract.js'
  const worker = new Worker(new URL(file, import.meta.url), {
    workerData: { bytes: Uint8Array.from(bytes), pdf }, execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 384 },
  })
  const abort = () => { void worker.terminate() }
  deadline.addEventListener('abort', abort, { once: true })
  return new Promise<Section[]>((resolve, reject) => {
    worker.once('message', resolve)
    worker.once('error', reject)
    worker.once('exit', () => reject(new Error('Document extraction stopped')))
  }).finally(() => {
    deadline.removeEventListener('abort', abort)
    void worker.terminate()
  })
}

export function chunks(sections: Section[]) {
  const result: Section[] = []
  for (const { location, body } of sections) {
    const text = body.trim()
    for (let start = 0; start < text.length; start += 920) {
      result.push({ location: location + (start ? ' +' + start : ''), body: text.slice(start, start + 1040) })
      if (start + 1040 >= text.length) break
    }
  }
  return result
}
