// Dedicated worker: parsers receive bytes, never a URL, workspace path or shell command.
import { parentPort, workerData } from 'node:worker_threads'

async function extract({ bytes, pdf }: { bytes: Uint8Array; pdf: boolean }) {
  if (pdf) {
    const { extractText } = await import('unpdf')
    const { text } = await extractText(bytes)
    return text.map((body, i) => ({ location: 'p. ' + (i + 1), body }))
  }
  const { unzipSync } = await import('fflate')
  let size = 0, entries = 0
  unzipSync(bytes, { filter(file) {
    size += file.originalSize
    if (++entries > 4000 || size > 64 * 1024 * 1024) throw new Error('Workbook size limit')
    return false
  } })
  const { default: read } = await import('read-excel-file/node')
  const sheets = await read(Buffer.from(bytes))
  return sheets.flatMap(({ sheet, data }) => data.map((row, i) => ({
    location: sheet + ' #' + (i + 1),
    body: row.map(cell => cell instanceof Date ? cell.toISOString() : String(cell ?? '')).join(' | '),
  })))
}

if (parentPort) {
  const sections = (await extract(workerData)).filter(s => s.body.trim().length)
  if (!sections.length || sections.length > 50000 || sections.reduce((n, s) => n + s.body.length, 0) > 2000000)
    throw new Error('Document empty or too large')
  parentPort.postMessage(sections)
}
