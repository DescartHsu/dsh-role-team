import type { DatabaseSync } from 'node:sqlite'
import type { Input } from '../../shared/index.js'
import { readingNote, type ReadingNote, type ShelfPage } from '../../shared/reading.js'
import { recallQuery } from '../training/recall.js'

// A second copy of a book shares its lessons. A spreadsheet is searchable reference
// material, never an implicit book to send in full to a model.
const titles = `SELECT hash,min(path) path FROM docs WHERE scope=? AND error IS NULL
 AND lower(path) NOT LIKE '%.csv' AND lower(path) NOT LIKE '%.tsv' AND lower(path) NOT LIKE '%.xlsx' GROUP BY hash`
const catalog = `WITH titles AS (${titles})
 SELECT l.hash,t.path,count(*) units,count(studied) studied,
 sum(streak>=2) mastered, sum(CASE WHEN due<=? THEN 1 ELSE 0 END) due
 FROM lessons l JOIN titles t ON t.hash=l.hash WHERE l.scope=? GROUP BY l.hash ORDER BY t.path COLLATE NOCASE`

function source(db: DatabaseSync, scope: string, hash: string) {
  return db
    .prepare('SELECT min(path) name FROM docs WHERE scope=? AND hash=? AND error IS NULL')
    .get(scope, hash)?.name
}
function decode(text: unknown) {
  return readingNote.parse(JSON.parse(String(text)))
}
export function shelf(
  db: DatabaseSync,
  scope: string,
  { book, offset = 0, notesOffset = 0 }: Input<'roleBooks'>,
): ShelfPage {
  const all = db.prepare(catalog).all(scope, Date.now(), scope)
  const result: ShelfPage = {
    total: all.length,
    finished: 0,
    studied: 0,
    mastered: 0,
    units: 0,
    due: 0,
    books: [],
    notes: [],
    conflicts: [],
  }
  for (const b of all) {
    if (b.studied === b.units) result.finished++
    result.studied += Number(b.studied)
    result.units += Number(b.units)
    result.mastered += Number(b.mastered)
    result.due += Number(b.due)
  }
  const position =
    db.prepare(`SELECT p.location FROM lessons l JOIN passages p ON p.id=l.first AND p.hash=l.hash AND p.scope=l.scope
    WHERE l.scope=? AND l.hash=? AND l.seq=?`)
  const latest = db.prepare(
    'SELECT note FROM lessons WHERE scope=? AND hash=? AND seq=? AND note IS NOT NULL',
  )
  result.books = all.slice(offset, offset + 12).map((b) => {
    const hash = String(b.hash),
      studied = Number(b.studied),
      units = Number(b.units)
    const last = latest.get(scope, hash, studied)
    return {
      hash,
      path: String(b.path),
      units,
      studied,
      mastered: Number(b.mastered),
      location: String(position.get(scope, hash, Math.min(units, studied + 1))?.location ?? ''),
      overview: last ? decode(last.note).overview : '',
    }
  })
  const id = result.books.find((b) => b.hash === book)?.hash ?? result.books[0]?.hash
  if (!id) return result
  result.selected = id
  result.notes = db
    .prepare(
      `SELECT * FROM lessons WHERE scope=? AND hash=? AND note IS NOT NULL
    ORDER BY seq DESC LIMIT 8 OFFSET ?`,
    )
    .all(scope, id, notesOffset)
    .map((row) => {
      const note = decode(row.note)
      const name = note.comparison && source(db, scope, note.comparison.hash)
      if (!name) delete note.comparison
      return {
        seq: Number(row.seq),
        at: Number(row.studied),
        due: Number(row.due),
        reviews: Number(row.reviews),
        streak: Number(row.streak),
        note,
        peer: name ? String(name) : undefined,
      }
    })
  result.conflicts = db
    .prepare(
      `WITH titles AS (${titles}), labels AS (
    SELECT DISTINCT a.label FROM specs a JOIN specs b ON b.label=a.label AND b.scope=a.scope
    AND b.hash<>a.hash AND b.value<>a.value JOIN titles t ON t.hash=b.hash WHERE a.scope=? AND a.hash=? LIMIT 8)
    SELECT DISTINCT s.label,s.value,p.location,t.path FROM specs s JOIN labels ON labels.label=s.label
    JOIN titles t ON s.hash=t.hash JOIN passages p ON p.id=s.passage AND p.scope=s.scope AND p.hash=s.hash
    WHERE s.scope=? ORDER BY s.label,t.path LIMIT 24`,
    )
    .all(scope, scope, id, scope)
    .map((r) => ({
      label: String(r.label),
      value: String(r.value),
      location: String(r.location),
      path: String(r.path),
    }))
  return result
}

export type Passage = { body: string; location: string }
export type Lesson = {
  hash: string
  seq: number
  chapter: string
  passages: Passage[]
  prior?: ReadingNote
  peers: (Passage & { hash: string })[]
  review?: { note: ReadingNote; streak: number; reviews: number }
  last: boolean
}
export function nextLesson(
  db: DatabaseSync,
  scope: string,
  manual?: { book?: string; review?: boolean },
): Lesson | undefined {
  const params = [scope, scope, manual?.book ?? null, manual?.book ?? null]
  const base = `WITH titles AS (${titles}) SELECT l.* FROM lessons l JOIN titles t ON t.hash=l.hash
    WHERE l.scope=? AND (? IS NULL OR l.hash=?)`
  const unread = manual?.review
    ? undefined
    : db
        .prepare(
          base +
            ` AND l.note IS NULL
    AND (l.seq=1 OR EXISTS (SELECT 1 FROM lessons prev WHERE prev.scope=l.scope AND prev.hash=l.hash AND prev.seq=l.seq-1 AND prev.studied IS NOT NULL))
    ORDER BY (l.seq>1) DESC,t.path COLLATE NOCASE,l.seq LIMIT 1`,
        )
        .get(...params)
  const due =
    manual && !manual.review
      ? undefined
      : db
          .prepare(
            base +
              ` AND l.note IS NOT NULL AND l.due<=?
    ORDER BY l.due,l.seq LIMIT 1`,
          )
          .get(...params, manual ? Number.MAX_SAFE_INTEGER : Date.now())
  // Alternate reading and spaced reviews so a backlog of either cannot starve the other.
  const clock =
    unread && due
      ? db.prepare('SELECT max(studied) s, max(reviewed) r FROM lessons WHERE scope=?').get(scope)
      : undefined
  const row = clock && Number(clock.r) > Number(clock.s) ? unread : (due ?? unread)
  if (!row) return
  const hash = String(row.hash),
    seq = Number(row.seq)
  const passages = db
    .prepare(`SELECT location,body FROM passages WHERE scope=? AND hash=? AND id BETWEEN ? AND ? ORDER BY id`)
    .all(scope, hash, row.first, row.last)
    .map((p) => ({ location: String(p.location), body: String(p.body) }))
  if (!passages.length) return
  const result: Lesson = {
    hash,
    seq,
    chapter: String(row.chapter),
    passages,
    peers: [],
    last: !db.prepare('SELECT 1 FROM lessons WHERE scope=? AND hash=? AND seq=?').get(scope, hash, seq + 1),
  }
  if (row.note) {
    result.review = { note: decode(row.note), streak: Number(row.streak), reviews: Number(row.reviews) }
    return result
  }
  const prev = db
    .prepare('SELECT note FROM lessons WHERE scope=? AND hash=? AND seq=?')
    .get(scope, hash, seq - 1)
  if (prev?.note) result.prior = decode(prev.note)
  const match = recallQuery([result.chapter, ...passages.map((p) => p.body)].join(' '))
  const terms = (match.codes.length ? match.codes.flatMap((c) => c.split(/[-_.]/)) : match.terms).slice(0, 18)
  if (terms.length) {
    const candidates = db
      .prepare(
        `WITH titles AS (${titles}) SELECT p.body,p.location,p.hash FROM passages p
      JOIN terms ON terms.rowid=p.id JOIN titles t ON p.hash=t.hash WHERE p.scope=? AND p.hash<>? AND terms MATCH ?
      ORDER BY bm25(terms) LIMIT 16`,
      )
      .all(scope, scope, hash, terms.map((t) => '"' + t + '"').join(' OR '))
    result.peers = candidates
      .map((p) => ({ body: String(p.body), location: String(p.location), hash: String(p.hash) }))
      .filter((p) => match.score(p.body, p.location) > 0)
      .slice(0, 3)
  }
  return result
}
