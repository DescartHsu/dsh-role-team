import { randomBytes } from 'node:crypto'
import { inspectModel, maxModelBytes, partLength, transferLength } from '../shared/office-model.js'
import type { Index } from './storage/index.js'

type Request = { runId: string; seatId: string }
type Upload = Request & { transfer?: string; parts: string[]; expires: number }
type Ref = { revision: string; parts: number }
export class OfficeUploads {
  private uploads = new Map<string, Upload>()
  append(input: Request & { ticket?: string; transfer?: string; part: number; data: string }) {
    const now = Date.now()
    for (const [id, value] of this.uploads) if (value.expires <= now) this.uploads.delete(id)
    const { runId, seatId, transfer } = input
    const size = transfer ? transferLength : partLength
    // A retry of the initial request may arrive before the client knows its ticket.
    let ticket = input.ticket
    if (!ticket && input.part === 0) {
      if (transfer)
        ticket = [...this.uploads].find(([, u]) => u.transfer === transfer && u.runId === runId && u.seatId === seatId)?.[0]
      if (!ticket && this.uploads.size < 4) {
        ticket = randomBytes(16).toString('hex')
        this.uploads.set(ticket, { runId, seatId, transfer, parts: [], expires: 0 })
      }
    }
    if (!ticket) throw Error('Model upload unavailable')
    const value = this.uploads.get(ticket)
    if (
      !value ||
      value.runId !== runId ||
      value.seatId !== seatId ||
      value.transfer !== transfer ||
      input.part > value.parts.length ||
      (input.part > 0 && value.parts[input.part - 1].length !== size) ||
      (input.part < value.parts.length && (!transfer || value.parts[input.part] !== input.data))
    )
      throw Error('Invalid model upload')
    if (input.part === value.parts.length) value.parts.push(input.data)
    value.expires = now + 120000
    return ticket
  }
  async store(index: Index, runId: string, seatId: string, ticket: string) {
    const upload = this.uploads.get(ticket)
    if (!upload || upload.runId !== runId || upload.seatId !== seatId || upload.expires <= Date.now())
      throw Error('Model upload expired')
    this.uploads.delete(ticket)
    const data = upload.parts.join('')
    const bytes = Buffer.from(data, 'base64')
    if (bytes.length > maxModelBytes || bytes.toString('base64') !== data) throw Error('Invalid model data')
    inspectModel(bytes)
    const ref = { seatId, revision: randomBytes(16).toString('hex'), parts: Math.ceil(data.length / partLength) }
    try {
      for (let i = 0; i < ref.parts; i++) {
        const id = ref.revision + '-' + i
        const content = data.slice(i * partLength, (i + 1) * partLength)
        await index.officeParts.put({ id, content })
        if (index.officeParts.get(id)?.content !== content) throw Error('Model part not stored')
      }
    } catch (err) {
      await dropModel(index, ref)
      throw err
    }
    return ref
  }
}
export async function dropModel(index: Index, ref: Ref) {
  for (let i = 0; i < ref.parts; i++) await index.officeParts.delete(ref.revision + '-' + i)
}
