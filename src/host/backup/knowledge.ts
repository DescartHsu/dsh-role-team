import { z } from 'zod'
import { join } from 'node:path'
import { existsSync } from 'node:fs'
import { digest } from '../role-store/markdown.js'
import { knowledge, words, workspaceKey } from '../knowledge/storage.js'
import { check } from './codec.js'
const text = z.string(),
  num = z.int()
export const knowledgeRows = z.strictObject({
  docs: z.array(
    z.strictObject({
      scope: text,
      path: text,
      version: text.nullable(),
      hash: text.nullable(),
      checked: num,
      error: text.nullable(),
    }),
  ),
  passages: z.array(
    z.strictObject({
      id: num,
      scope: text,
      hash: text,
      location: text,
      body: text,
      checked: num,
      disputed: num,
      detail: text.nullable(),
    }),
  ),
  specs: z.array(z.strictObject({ scope: text, hash: text, label: text, value: text, passage: num })),
  journal: z.array(z.strictObject({ id: num, scope: text, at: num, kind: text, text })),
  flags: z.array(z.strictObject({ name: text })),
})
type Knowledge = z.infer<typeof knowledgeRows>
export const knowledgePath = (root: string, id: string) => join(root + '.knowledge', digest(id) + '.sqlite')
// Do not accept a database file or SQL from a portable archive. Store typed
// application rows and rebuild the FTS index on the receiving machine.
export function exportKnowledge(root: string, id: string) {
  if (!existsSync(knowledgePath(root, id))) return
  return knowledge(root, id, (db) =>
    knowledgeRows.parse({
      docs: db.prepare('SELECT * FROM docs ORDER BY rowid').all(),
      passages: db.prepare('SELECT * FROM passages ORDER BY id').all(),
      specs: db.prepare('SELECT * FROM specs ORDER BY rowid').all(),
      journal: db.prepare('SELECT * FROM journal ORDER BY id').all(),
      flags: db.prepare('SELECT * FROM flags ORDER BY name').all(),
    }),
  )
}
export function importKnowledge(root: string, id: string, data: Knowledge, from?: string, to?: string) {
  const remap = (scope: string) => (from && scope === workspaceKey(from) ? workspaceKey(to) : scope)
  check(!existsSync(knowledgePath(root, id)), 'conflict')
  knowledge(root, id, (db) => {
    const docs = db.prepare('INSERT INTO docs VALUES (?,?,?,?,?,?)')
    const passages = db.prepare('INSERT INTO passages VALUES (?,?,?,?,?,?,?,?)')
    const terms = db.prepare('INSERT INTO terms(rowid,words) VALUES (?,?)')
    const specs = db.prepare('INSERT INTO specs VALUES (?,?,?,?,?)')
    const journal = db.prepare('INSERT INTO journal VALUES (?,?,?,?,?)')
    const flags = db.prepare('INSERT INTO flags VALUES (?)')
    for (const d of data.docs) docs.run(remap(d.scope), d.path, d.version, d.hash, d.checked, d.error)
    for (const p of data.passages) {
      passages.run(p.id, remap(p.scope), p.hash, p.location, p.body, p.checked, p.disputed, p.detail)
      terms.run(p.id, words(p.location + ' ' + p.body).join(' '))
    }
    for (const s of data.specs) specs.run(remap(s.scope), s.hash, s.label, s.value, s.passage)
    for (const j of data.journal) journal.run(j.id, remap(j.scope), j.at, j.kind, j.text)
    for (const f of data.flags) flags.run(f.name)
  })
}
