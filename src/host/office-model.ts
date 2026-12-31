import { randomBytes } from 'node:crypto'
import { inspectModel, maxModelBytes, partLength } from '../shared/office-model.js'
import type { Index } from './storage/index.js'

type Request = { runId: string; seatId: string }
type Upload = Request & { parts: string[]; expires: number }
type Ref = { revision: string; parts: number }
export class OfficeUploads {
  private uploads = new Map<string, Upload>()
  append(input: Request & { ticket?: string; part: number; data: string }) {
    const now = Date.now()
    for (const [id, value] of this.uploads) if (value.expires <= now) this.uploads.delete(id)
    const ticket = input.ticket ?? randomBytes(16).toString('hex')
    if (!input.ticket && input.part === 0 && this.uploads.size < 4)
      this.uploads.set(ticket, { runId: input.runId, seatId: input.seatId, parts: [], expires: 0 })
    const value = this.uploads.get(ticket)
    if (
      !value ||
      value.runId !== input.runId ||
      value.seatId !== input.seatId ||
      input.part !== value.parts.length ||
      (input.part > 0 && value.parts[input.part - 1].length !== partLength)
    )
      throw Error('Invalid model upload')
    value.parts.push(input.data)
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
    const ref = { seatId, revision: randomBytes(16).toString('hex'), parts: upload.parts.length }
    try {
      for (const [i, content] of upload.parts.entries())
        await index.officeParts.put({ id: ref.revision + '-' + i, content })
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
