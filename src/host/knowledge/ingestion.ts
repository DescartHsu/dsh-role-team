import type { FileSystem, FsTarget } from '@deepseek-ai/dsh-fs'
import type { DatabaseSync } from 'node:sqlite'
import { createHash } from 'node:crypto'
import { join, relative } from 'node:path'
import { trainingWorkspacePath } from '../isolation/index.js'
import { knowledge, journal, words, workspaceKey } from './storage.js'
import { extractDocument } from './documents.js'
import { segment } from './sections.js'

const supported = /\.(md|markdown|txt|rst|csv|tsv|pdf|epub|docx|xlsx)$/i
const skip =
  /^(?:[.~]|node_modules$|vendor$|dist$|build$)|password|credential|secret|private[-_ ]?key|密码|密钥/i
type Entry = { path: string; version: string; size?: number; target: FsTarget }
type Change = { path: string; version: string; hash: string; error?: string }

// Conservative conflict candidates only. Keep the literal unit, model and parameter label
// together. Different conditions or document revisions always require a human check.
export function specifications(body: string) {
  const specs = []
  for (const line of body.split(/\r?\n/)) {
    const text = line
      .normalize('NFKC')
      .trim()
      .replace(/\s+/g, ' ')
      .replace(/(\d)\s*[|,]\s*(?=[a-z°%])/gi, '$1 ')
    const match =
      /^(.{2,90}?)\s*(?:[:=|]|,\s*|\s)\s*(-?\d+(?:\.\d+)?)\s*(mm|cm|kg|g|m\/s|bar|mpa|n\/mm|n|kw|v|°c|%)(?:\s|$|[,;|])/i.exec(
        text,
      )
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

export async function scan(
  stage: DatabaseSync,
  fs: FileSystem,
  root: string,
  id: string,
  configured: string,
  signal: AbortSignal,
  manual = false,
) {
  const cwd = await trainingWorkspacePath(configured, root)
  const scope = workspaceKey(configured)
  const files = await discover(fs, cwd, signal)
  const known = knowledge(
    root,
    id,
    (db) =>
      new Map(
        db
          .prepare('SELECT * FROM docs WHERE scope=?')
          .all(scope)
          .map((d) => [
            String(d.path),
            { version: String(d.version), hash: String(d.hash), error: !!d.error },
          ]),
      ),
  )
  const removed = [...known.keys()].filter((path) => !files.has(path))
  const changes: Change[] = []
  // A private temporary database spills to disk. No write lock on the role while parsing.
  stage.exec(
    'CREATE TABLE parts(file INTEGER, chapter TEXT, place TEXT, body TEXT, terms TEXT, specs TEXT); CREATE INDEX parts_file ON parts(file)',
  )
  const add = stage.prepare('INSERT INTO parts VALUES(?,?,?,?,?,?)')
  const content = new Map<string, number>()
  const hashes = new Set(
    [...known.values()].filter((item) => !item.error && item.version.startsWith('book1:')).map((d) => d.hash),
  )
  let partial = false,
    used = 0,
    count = 0
  for (const { path, target, version, size } of files.values()) {
    signal.throwIfAborted()
    const old = known.get(path)
    const edition = 'book1:' + version
    if (old?.version === edition && !(manual && old.error)) continue
    if (count >= 16 || used >= 4000000) {
      partial = true
      // Do not serve obsolete passages while a changed document waits in the backlog.
      if (old && old.version !== version) removed.push(path)
      continue
    }
    count++
    let hash = ''
    try {
      const digest = createHash('sha256')
      const parse = segment((chapter, place, body) => {
        used += body.length
        const location = chapter ? chapter + ' · ' + place : place
        add.run(
          count,
          chapter,
          location,
          body,
          words(location + ' ' + body).join(' '),
          JSON.stringify(specifications(body)),
        )
      })
      const binary = /\.(pdf|xlsx|epub|docx)$/i.test(path)
      if (binary) {
        const bytes = await fs.readBytes(target, signal, size ?? Number.MAX_SAFE_INTEGER)
        hash = digest.update(bytes).digest('hex')
        if (!hashes.has(hash)) {
          const format = /\.epub$/i.test(path)
            ? 'epub'
            : /\.docx$/i.test(path)
              ? 'docx'
              : /\.pdf$/i.test(path)
          await extractDocument(bytes, format, signal, parse.section)
        }
      } else {
        const decoder = new TextDecoder('utf-8', { fatal: true })
        let offset = 0
        while (size === undefined || offset < size) {
          signal.throwIfAborted()
          const length = Math.min(256 * 1024, (size ?? Infinity) - offset)
          const bytes = await fs.readByteRange(target, { offset, length }, signal)
          if (!bytes.byteLength) break
          offset += bytes.byteLength
          digest.update(bytes)
          parse.text(decoder.decode(bytes, { stream: true }))
        }
        if (size !== undefined && offset !== size) throw new Error('Incomplete file')
        parse.text(decoder.decode(), true)
        hash = digest.digest('hex')
      }
      const current = await fs.stat(target, signal)
      if (current?.version !== version) throw new Error('File changed while reading')
      if (!hashes.has(hash)) {
        if (!stage.prepare('SELECT 1 FROM parts WHERE file=? LIMIT 1').get(count)) throw new Error('No text')
        content.set(hash, count)
        hashes.add(hash)
      }
      changes.push({ path, version: edition, hash })
    } catch {
      signal.throwIfAborted()
      changes.push({ path, version: edition, hash, error: 'unreadable' })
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
    const spec = db.prepare('INSERT INTO specs VALUES(?,?,?,?,?)')
    const insert = db.prepare('INSERT INTO passages(scope,hash,location,body,checked) VALUES(?,?,?,?,?)')
    const terms = db.prepare('INSERT INTO terms(rowid,words) VALUES(?,?)')
    const unit = db.prepare('INSERT INTO lessons(scope,hash,seq,chapter,first,last) VALUES(?,?,?,?,?,?)')
    const parts = stage.prepare('SELECT * FROM parts WHERE file=? ORDER BY rowid')
    for (const [hash, file] of content) {
      // Rebuild pre-bookshelf indexes once, with the same hash and stable citations.
      for (const table of ['passages', 'specs', 'lessons'])
        db.prepare('DELETE FROM ' + table + ' WHERE scope=? AND hash=?').run(scope, hash)
      let first = 0,
        last = 0,
        seq = 0,
        chapter = '',
        length = 0
      function finish() {
        if (first) unit.run(scope, hash, ++seq, chapter, first, last)
        first = length = 0
      }
      for (const part of parts.iterate(file)) {
        const body = String(part.body)
        if (part.chapter !== chapter || length + body.length > 6400 || (first && last - first >= 23)) finish()
        chapter = String(part.chapter)
        last = Number(insert.run(scope, hash, part.place, body, at).lastInsertRowid)
        first ||= last
        length += body.length
        terms.run(last, part.terms)
        for (const { label, value } of JSON.parse(String(part.specs)))
          spec.run(scope, hash, label, value, last)
      }
      finish()
    }
    const put = db.prepare('INSERT OR REPLACE INTO docs VALUES(?,?,?,?,?,?)')
    const values = db.prepare('SELECT label,value FROM specs WHERE scope=? AND hash=? LIMIT 5000')
    for (const { path, version, hash, error } of changes) {
      put.run(scope, path, version, hash, at, error ?? null)
      const previous = known.get(path)?.hash
      if (previous && previous !== hash && !error) {
        const before = new Map(values.all(scope, previous).map((s) => [String(s.label), String(s.value)]))
        const current = values
          .all(scope, hash)
          .map((s) => ({ label: String(s.label), value: String(s.value) }))
        for (const { label, value } of current) {
          if (!before.has(label) || before.get(label) === value) continue
          const change = path + ' · ' + label + ' · ' + before.get(label) + ' → ' + value
          journal(db, scope, 'revision', change)
          revisions.push(change)
        }
      }
      if (hash !== known.get(path)?.hash || error)
        journal(
          db,
          scope,
          error ?? 'document',
          JSON.stringify({ path, revision: hash, previous: known.get(path)?.hash }),
        )
    }
    if (removed.length || changes.length) {
      for (const table of ['passages', 'specs', 'lessons'])
        db.prepare(
          'DELETE FROM ' +
            table +
            ' WHERE scope=? AND hash NOT IN (SELECT hash FROM docs WHERE scope=? AND error IS NULL)',
        ).run(scope, scope)
      db.prepare('UPDATE passages SET disputed=0 WHERE scope=?').run(scope)
      db.prepare(
        `UPDATE passages SET disputed=1 WHERE scope=? AND id IN
        (SELECT passage FROM specs WHERE scope=? AND label IN
         (SELECT label FROM specs WHERE scope=? GROUP BY label HAVING count(DISTINCT value)>1))`,
      ).run(scope, scope, scope)
    }
    const conflicts = Number(
      db.prepare('SELECT count(*) n FROM passages WHERE scope=? AND disputed').get(scope)!.n,
    )
    return {
      added: content.size,
      removed: removed.length,
      changed: changes.length,
      revision: revisions[0],
      errors: changes.filter((c) => c.error).length,
      conflicts,
      partial,
    }
  }
}
