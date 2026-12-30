import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import type { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { trainingWorkspacePath } from '../isolation/index.js'
import { knowledge, journal, passage, workspaceKey } from './storage.js'
import { chunks, extractDocument, maxBytes, type Section } from './documents.js'

const supported = /\.(md|markdown|txt|rst|csv|tsv|pdf|xlsx)$/i
const skip = /^(?:[.~]|node_modules$|vendor$|dist$|build$)|password|credential|secret|private[-_ ]?key|密码|密钥/i
type Entry = { path: string; version: string; size?: number; target: FsTarget }
type Change = { path: string; version: string; hash: string; error?: string }

// Conservative conflict candidates only. Keep the literal unit, model and parameter label
// together. Different conditions or document revisions always require a human check.
export function specifications(body: string) {
  const specs = []
  for (const line of body.split(/\r?\n/)) {
    const text = line.normalize('NFKC').trim().replace(/\s+/g, ' ').replace(/(\d)\s*[|,]\s*(?=[a-z°%])/gi, '$1 ')
    const match = /^(.{2,90}?)\s*(?:[:=|]|,\s*|\s)\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|kg|g|m\/s|bar|mpa|n\/mm|n|kw|v|°c|%)(?:\s|$|[,;|])/i.exec(text)
    if (!match || !/[a-zA-Z\p{Script=Han}]/u.test(match[1])) continue
    specs.push({ label: (match[1].trim() + ' ' + match[3]).toLowerCase(), value: String(Number(match[2])) })
  }
  return specs
}

async function discover(fs: FileSystem, cwd: string, signal: AbortSignal) {
  const root = await fs.resolve(cwd, { signal })
  const dirs = [{ path: '', target: root }]
  const files = new Map<string, Entry>()
  for (const folder of dirs) {
    signal.throwIfAborted()
    // Abort a failed traversal instead of mistaking a temporarily inaccessible directory for deletions.
    for (const item of await fs.listDir(folder.target, signal)) {
      if (skip.test(item.name) || !fs.contains(root, item.target)) continue
      const path = join(folder.path, item.name)
      if (relative(join(cwd, path), fs.processPath(item.target))) continue
      if (item.type === 'directory') dirs.push({ path, target: item.target })
      if (item.type === 'file' && supported.test(path)) {
        const info = item.version ? item : await fs.stat(item.target, signal)
        if (!info?.version) throw new Error('File changed during scan')
        files.set(path, { path, target: item.target, version: info.version, size: info.size })
      }
      if (dirs.length > 5000 || files.size > 50000) throw new Error('Choose a smaller document directory')
    }
  }
  return files
}

export async function scan(fs: FileSystem, root: string, id: string, configured: string, signal: AbortSignal, manual = false) {
  const cwd = await trainingWorkspacePath(configured, root)
  const scope = workspaceKey(configured)
  const files = await discover(fs, cwd, signal)
  const known = knowledge(root, id, db => new Map(db.prepare('SELECT * FROM docs WHERE scope=?').all(scope)
    .map(d => [String(d.path), { version: String(d.version), hash: String(d.hash), error: !!d.error }])))
  const removed = [...known.keys()].filter(path => !files.has(path))
  const changes: Change[] = []
  const content = new Map<string, Section[]>()
  const hashes = new Set([...known.values()].filter(item => !item.error).map(d => d.hash))
  let partial = false, used = 0, count = 0
  for (const { path, target, version, size } of files.values()) {
    signal.throwIfAborted()
    const old = known.get(path)
    if (old?.version === version && !(manual && old.error)) continue
    if (count >= 16 || used >= 4000000) {
      partial = true
      // Do not serve obsolete passages while a changed document waits in the backlog.
      if (old) removed.push(path)
      continue
    }
    count++
    let hash = ''
    try {
      if ((size ?? 0) > maxBytes) throw new Error('Oversize')
      const bytes = await fs.readBytes(target, signal, maxBytes)
      const current = await fs.stat(target, signal)
      if (current?.version !== version) throw new Error('File changed while reading')
      hash = createHash('sha256').update(bytes).digest('hex')
      if (!hashes.has(hash)) {
        const binary = /\.(pdf|xlsx)$/i.test(path)
        const sections = binary ? await extractDocument(bytes, /\.pdf$/i.test(path), signal)
          : [{ location: 'text', body: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }]
        const length = sections.reduce((n, section) => n + section.body.length, 0)
        if (length > 2000000 || sections.some(s => s.body.includes('\0'))) throw new Error('Unsupported text')
        const parts = chunks(sections)
        if (!parts.length) throw new Error('Empty document')
        used += length
        content.set(hash, parts)
        hashes.add(hash)
      }
      changes.push({ path, version, hash })
    } catch {
      signal.throwIfAborted()
      changes.push({ path, version, hash, error: 'unreadable' })
    }
  }
  return (db: DatabaseSync) => {
    const at = Date.now()
    const revisions: string[] = []
    const del = db.prepare('DELETE FROM docs WHERE scope=? AND path=?')
    for (const path of removed) {
      del.run(scope, path)
      journal(db, scope, 'removed', JSON.stringify({ path, revision: known.get(path)?.hash }))
    }
    const put = db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?,?,?,?)')
    const values = db.prepare('SELECT label,value FROM specs WHERE scope=? AND hash=? LIMIT 5000')
    for (const { path, version, hash, error } of changes) {
      put.run(scope, path, version, hash, at, error ?? null)
      const previous = known.get(path)?.hash
      if (previous && previous !== hash && !error) {
        const before = new Map(values.all(scope, previous).map(s => [String(s.label), String(s.value)]))
        const current = content.get(hash)?.flatMap(s => specifications(s.body)) ??
          values.all(scope, hash).map(s => ({ label: String(s.label), value: String(s.value) }))
        for (const { label, value } of current) {
          if (!before.has(label) || before.get(label) === value) continue
          const change = path + ' · ' + label + ' · ' + before.get(label) + ' → ' + value
          journal(db, scope, 'revision', change)
          revisions.push(change)
        }
      }
      if (hash !== known.get(path)?.hash || error)
        journal(db, scope, error ?? 'document', JSON.stringify({ path, revision: hash, previous: known.get(path)?.hash }))
    }
    const spec = db.prepare('INSERT INTO specs VALUES(?,?,?,?,?)')
    for (const [hash, parts] of content) {
      for (const { location, body } of parts) {
        const row = passage(db, scope, hash, location, body, at)
        for (const { label, value } of specifications(body)) spec.run(scope, hash, label, value, row)
      }
    }
    if (removed.length || changes.length) {
      for (const table of ['passages', 'specs'])
        db.prepare('DELETE FROM ' + table + ' WHERE scope=? AND hash NOT IN (SELECT hash FROM docs WHERE scope=? AND error IS NULL)').run(scope, scope)
      db.prepare('UPDATE passages SET disputed=0 WHERE scope=?').run(scope)
      db.prepare(`UPDATE passages SET disputed=1 WHERE scope=? AND id IN
        (SELECT passage FROM specs WHERE scope=? AND label IN
         (SELECT label FROM specs WHERE scope=? GROUP BY label HAVING count(DISTINCT value)>1))`).run(scope, scope, scope)
    }
    const conflicts = Number(db.prepare('SELECT count(*) n FROM passages WHERE scope=? AND disputed').get(scope)!.n)
    return { added: content.size, removed: removed.length, changed: changes.length, revision: revisions[0],
      errors: changes.filter(c => c.error).length, conflicts, partial }
  }
}
