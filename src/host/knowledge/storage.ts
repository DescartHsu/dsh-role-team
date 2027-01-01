import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, existsSync, lstatSync, chmodSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { digest } from '../role-store/markdown.js'
import type { StudyNote, StudyRecord } from '../../shared/study.js'
import type { ReadingNote } from '../../shared/reading.js'

// Never derive a filesystem path from a role name, workspace name or document title.
function location(root: string, id: string) {
  const dir = root + '.knowledge'
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  if (lstatSync(dir).isSymbolicLink()) throw new Error('Invalid knowledge directory')
  const path = join(dir, digest(id) + '.sqlite')
  if (existsSync(path) && !lstatSync(path).isFile()) throw new Error('Invalid knowledge file')
  return path
}
export const workspaceKey = (cwd?: string) => cwd ? digest(cwd) : ''

export function clearKnowledge(root: string, id: string) {
  const path = location(root, id)
  for (const suffix of ['', '-journal', '-shm', '-wal']) rmSync(path + suffix, { force: true })
}

// Connections never span an await. Commit a batch and its retrieval index together.
export function knowledge<T>(root: string, id: string, work: (db: DatabaseSync) => T): T {
  const path = location(root, id)
  const db = new DatabaseSync(path, { timeout: 1500 })
  try {
    if (process.platform !== 'win32') chmodSync(path, 0o600)
    db.exec(`
      CREATE TABLE IF NOT EXISTS docs (
        scope TEXT, path TEXT, version TEXT, hash TEXT, checked INTEGER, error TEXT, PRIMARY KEY(scope,path));
      CREATE INDEX IF NOT EXISTS doc_hash ON docs(scope,hash);
      CREATE TABLE IF NOT EXISTS passages (
        id INTEGER PRIMARY KEY, scope TEXT, hash TEXT, location TEXT, body TEXT, checked INTEGER,
        disputed INTEGER DEFAULT 0, detail TEXT);
      CREATE INDEX IF NOT EXISTS by_hash ON passages(scope,hash);
      CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5(words);
      CREATE TRIGGER IF NOT EXISTS remove_terms AFTER DELETE ON passages
        BEGIN DELETE FROM terms WHERE rowid = old.id; END;
      CREATE TABLE IF NOT EXISTS specs (scope TEXT, hash TEXT, label TEXT, value TEXT, passage INTEGER);
      CREATE INDEX IF NOT EXISTS by_label ON specs(scope,label);
      CREATE TABLE IF NOT EXISTS lessons (
        scope TEXT, hash TEXT, seq INTEGER, chapter TEXT, first INTEGER, last INTEGER,
        note TEXT, studied INTEGER, due INTEGER, reviews INTEGER DEFAULT 0, streak INTEGER DEFAULT 0,
        reviewed INTEGER, PRIMARY KEY(scope,hash,seq));
      CREATE INDEX IF NOT EXISTS book_locations ON lessons(scope,hash,first);
      CREATE INDEX IF NOT EXISTS reviews_due ON lessons(scope,due);
      CREATE INDEX IF NOT EXISTS doc_specs ON specs(scope,hash);
      CREATE TABLE IF NOT EXISTS journal (
        id INTEGER PRIMARY KEY, scope TEXT, at INTEGER, kind TEXT, text TEXT);
      CREATE TABLE IF NOT EXISTS flags (name TEXT PRIMARY KEY);
      BEGIN IMMEDIATE;
    `)
    const result = work(db)
    db.exec('COMMIT')
    return result
  } finally { db.close() }
}

export function words(text: string) {
  const terms = new Set<string>()
  for (const [word] of text.normalize('NFKC').toLowerCase().matchAll(/[\p{Script=Han}]+|[\p{L}\p{N}]+/gu)) {
    if (/^\p{Script=Han}/u.test(word) && word.length > 1) {
      for (let i = 1; i < word.length; i++) terms.add(word.slice(i - 1, i + 1))
    } else if (word.length <= 80) terms.add(word)
  }
  return [...terms]
}
export function journal(db: DatabaseSync, scope: string, kind: string, text: string, at = Date.now()) {
  db.prepare('INSERT INTO journal(scope,at,kind,text) VALUES(?,?,?,?)').run(scope, at, kind, text)
}

// A note is an additional way to find its original passage, never an independent source.
// Deleting the passage also removes the extra search terms.
export function indexPoints(db: DatabaseSync, scope: string, hash: string, seq: number, note: ReadingNote) {
  const lookup = db.prepare(`SELECT p.id FROM lessons l JOIN passages p
    ON p.scope=l.scope AND p.hash=l.hash AND p.id BETWEEN l.first AND l.last
    WHERE l.scope=? AND l.hash=? AND l.seq=? AND p.location=? AND instr(p.body,?)>0 ORDER BY p.id LIMIT 1`)
  const append = db.prepare("UPDATE terms SET words=words||' '||? WHERE rowid=?")
  for (const point of note.points) {
    const row = lookup.get(scope, hash, seq, point.location, point.quote)
    if (row) append.run(words(point.fact).join(' '), row.id)
  }
}

export function passage(db: DatabaseSync, scope: string, hash: string, location: string, text: string, checked: number, note?: StudyNote) {
  const { lastInsertRowid } = db.prepare('INSERT INTO passages(scope,hash,location,body,checked,disputed,detail) VALUES(?,?,?,?,?,?,?)')
    .run(scope, hash, location, text, checked, Number(!!note?.disputed), note ? JSON.stringify(note) : null)
  db.prepare('INSERT INTO terms(rowid,words) VALUES(?,?)').run(lastInsertRowid, words(location + ' ' + text).join(' '))
  return lastInsertRowid
}

const key = (n: StudyNote) => digest(JSON.stringify([n.topic, n.fact]))
export function putNote(db: DatabaseSync, note: StudyNote, old?: StudyNote) {
  const remove = db.prepare("DELETE FROM passages WHERE scope='web' AND hash=?")
  if (old) remove.run(key(old))
  remove.run(key(note))
  passage(db, 'web', key(note), note.topic, note.fact, note.at, note)
}
export function archive(db: DatabaseSync, row: StudyRecord) {
  if (!db.prepare("INSERT OR IGNORE INTO flags VALUES('imported')").run().changes) return
  for (const note of [...row.notes].reverse()) putNote(db, note)
  for (const event of [...row.history ?? []].reverse()) journal(db, 'web', event.outcome, JSON.stringify(event), event.at)
}

export function reviewCards(db: DatabaseSync, topic: string): StudyNote[] {
  return db.prepare("SELECT detail FROM passages WHERE scope='web' AND location=? ORDER BY checked DESC,id DESC")
    .all(topic).map(r => JSON.parse(String(r.detail)) as StudyNote)
}
