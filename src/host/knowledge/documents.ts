import { Worker } from 'node:worker_threads'

export type Section = { location: string; body: string; chapter?: string }
export type Format = boolean | 'epub' | 'docx'

export function extractDocument(
  bytes: Uint8Array,
  format: Format,
  signal: AbortSignal,
  emit?: (section: Section) => void,
) {
  signal.throwIfAborted()
  const file = import.meta.url.endsWith('.ts') ? './extract.ts' : './extract.js'
  const data =
    emit &&
    bytes.buffer instanceof ArrayBuffer &&
    !bytes.byteOffset &&
    bytes.byteLength === bytes.buffer.byteLength
      ? (bytes as Uint8Array<ArrayBuffer>)
      : Uint8Array.from(bytes)
  const worker = new Worker(new URL(file, import.meta.url), {
    workerData: { bytes: data, format },
    transferList: [data.buffer],
    execArgv: [],
    resourceLimits: { maxOldGenerationSizeMb: 384 },
  })
  const abort = () => {
    void worker.terminate()
  }
  signal.addEventListener('abort', abort, { once: true })
  const sections: Section[] = []
  return new Promise<Section[]>((resolve, reject) => {
    worker.on('message', (section: Section | null) => {
      try {
        signal.throwIfAborted()
        if (!section) return resolve(sections)
        if (emit) emit(section)
        else sections.push(section)
      } catch (err) {
        reject(err)
        abort()
      }
    })
    worker.once('error', reject)
    worker.once('exit', () => reject(new Error('Document extraction stopped')))
  }).finally(() => {
    signal.removeEventListener('abort', abort)
    void worker.terminate()
  })
}
