import type { DatabaseSync } from 'node:sqlite'
import type { KnowledgeHit } from '../../shared/background.js'
import type { StudyNote } from '../../shared/study.js'
import { recallQuery } from '../training/recall.js'
import { words } from './storage.js'
import { readingNote } from '../../shared/reading.js'

// Only an explicit filename or a quoted title narrows retrieval to a book.
// Ordinary words in a filename must not make unrelated questions match.
function requestedTitles(db: DatabaseSync, scope: string, query: string) {
  if (!scope || !/《[^》]+》|\.(?:pdf|epub|docx|txt|md|markdown|rst)\b/i.test(query)) return []
  const text = query.normalize('NFKC').toLowerCase()
  const rows = db.prepare('SELECT path,hash FROM docs WHERE scope=? AND error IS NULL').all(scope)
  return rows
    .flatMap((row) => {
      const name = String(row.path).split(/[\\/]/).at(-1)!.normalize('NFKC').toLowerCase()
      const title = '《' + name.replace(/\.[^.]+$/, '') + '》'
      const token = text.includes(title) ? title : name
      const start = text.indexOf(token)
      if (start < 0 || (token === name && start && /[\w.-]/.test(text[start - 1]))) return []
      return [{ hash: String(row.hash), token }]
    })
    .slice(0, 12)
}

export function search(
  db: DatabaseSync,
  scope: string,
  web: boolean,
  query: string,
  options: {
    recall?: boolean
    limit?: number
    offset?: number
  } = {},
): KnowledgeHit[] {
  const titles = requestedTitles(db, scope, query)
  if (titles.length) {
    query = query.normalize('NFKC').toLowerCase()
    for (const { token } of titles) query = query.replaceAll(token, ' ')
  }
  const match = recallQuery(query)
  const strict = match.codes.length > 0
  // Existing FTS rows split hyphens and may join a code to adjacent Chinese text.
  // Use prefix matches only as candidates. Check the full ID before counting a hit.
  const expression = strict
    ? match.codes
        .map(
          (code) =>
            '(' +
            code
              .split(/[-_.]/)
              .slice(0, 6)
              .map((part) => '"' + part + '"*')
              .join(' AND ') +
            ')',
        )
        .join(' OR ')
    : (options.recall ? match.terms : words(query))
        .slice(0, 36)
        .map((t) => '"' + t + '"')
        .join(' OR ')
  if (!expression && query.trim() && !titles.length) return []
  const limit = options.limit ?? 12
  if (limit <= 0) return []
  const offset = options.offset ?? 0
  let skip = strict ? offset : 0
  const stmt =
    db.prepare(`SELECT p.*, (SELECT min(path) FROM docs d WHERE d.hash=p.hash AND d.scope=p.scope AND d.error IS NULL) AS source
    FROM passages p ${expression ? 'JOIN terms ON terms.rowid=p.id' : ''}
    WHERE (p.scope=? OR (p.scope='web' AND ?)) ${options.recall ? 'AND NOT p.disputed' : ''}
    ${titles.length ? 'AND p.hash IN (' + titles.map(() => '?').join(',') + ')' : ''}
    ${expression ? 'AND terms MATCH ? ORDER BY bm25(terms),' : 'ORDER BY'} p.checked DESC,p.id DESC
    ${strict ? '' : 'LIMIT ? OFFSET ?'}`)
  const args = [
    scope,
    Number(web && !titles.length),
    ...titles.map((t) => t.hash),
    ...(expression ? [expression] : []),
    ...(strict ? [] : [limit, offset]),
  ]
  const lesson = db.prepare(
    'SELECT note FROM lessons WHERE scope=? AND hash=? AND first<=? AND last>=? AND note IS NOT NULL ORDER BY first DESC LIMIT 1',
  )
  const hits: KnowledgeHit[] = []
  for (const r of stmt.iterate(...args)) {
    if (strict && !match.score(String(r.body), String(r.location))) continue
    if (skip > 0) {
      skip--
      continue
    }
    const note = r.detail ? (JSON.parse(String(r.detail)) as StudyNote) : undefined
    const body = String(r.body)
    const excerpt =
      strict && options.recall && !note
        ? body
            .split(/\r?\n/)
            .filter((line) => match.score(line, String(r.location)))
            .join('\n')
        : body
    const extras: string[] = []
    if (!note && (options.recall || query.trim() || titles.length) && !r.disputed) {
      const entry = lesson.get(scope, r.hash, r.id, r.id)
      if (entry?.note) {
        const book = readingNote.parse(JSON.parse(String(entry.note)))
        for (const point of book.points) {
          if (
            !excerpt.includes(point.quote) ||
            point.location !== r.location ||
            !(strict
              ? match.score(point.quote) && match.score(point.fact)
              : titles.length || match.score(point.quote + ' ' + point.fact))
          )
            continue
          extras.push('[Reading note] ' + point.fact + ' «' + point.quote + '»')
          if (
            book.comparison &&
            db
              .prepare('SELECT 1 FROM docs WHERE scope=? AND hash=? AND error IS NULL')
              .get(scope, book.comparison.hash)
          )
            extras.push('[Possible disagreement between books. Verify against originals.]')
          const update = book.update
          if (update?.sources.length && update.fact && update.anchor === point.quote) {
            extras.push(
              '[Web check ' +
                update.state +
                ' ' +
                new Date(update.at).toISOString().slice(0, 10) +
                '] ' +
                update.fact +
                ' ' +
                update.sources.map((s) => s.url).join(' '),
            )
          }
        }
      }
    }
    hits.push({
      kind: note ? 'web' : 'local',
      location: String(r.location),
      checked: Number(r.checked),
      source: note ? note.sources.map((s) => s.url).join(' · ') : String(r.source),
      disputed: !!r.disputed,
      revision: String(r.hash),
      text: note
        ? [
            note.fact,
            note.conditions,
            ...note.sources.map(
              (s) => '[' + (s.evidence ?? 'snippet') + (s.page ? ' ' + s.page : '') + '] ' + s.quote,
            ),
          ]
            .filter(Boolean)
            .join('\n')
        : [excerpt, ...extras].join('\n'),
    })
    if (hits.length >= limit) break
  }
  if (
    titles.length &&
    !strict &&
    !offset &&
    options.recall &&
    (!query.trim() || /总结|概述|全书|要点|读书笔记|概要|overview|summari[sz]e|summary/i.test(query))
  ) {
    for (const { hash } of titles) {
      const latest = db
        .prepare(
          `SELECT l.note, l.studied, l.seq, min(d.path) path FROM lessons l JOIN docs d
        ON d.scope=l.scope AND d.hash=l.hash WHERE l.scope=? AND l.hash=? AND l.note IS NOT NULL AND d.error IS NULL
        AND NOT EXISTS(SELECT 1 FROM passages WHERE scope=l.scope AND hash=l.hash AND disputed)
        GROUP BY l.seq ORDER BY l.seq DESC LIMIT 1`,
        )
        .get(scope, hash)
      if (!latest) continue
      const book = readingNote.parse(JSON.parse(String(latest.note)))
      hits.unshift({
        source: String(latest.path),
        kind: 'local',
        revision: hash,
        location: 'Overview through section ' + latest.seq,
        text: '[Generated overview, verify details against the original] ' + book.overview,
        checked: Number(latest.studied),
        disputed: false,
      })
    }
  }
  return hits.slice(0, limit)
}

export function page(db: DatabaseSync, scope: string, query: string, offset = 0) {
  const stats = db
    .prepare(
      `SELECT count(*) documents,count(DISTINCT CASE WHEN error IS NULL THEN hash END) AS n,
    count(error) unreadable FROM docs WHERE scope=?`,
    )
    .get(scope)!
  return {
    documents: Number(stats.documents),
    unique: Number(stats.n),
    unreadable: Number(stats.unreadable),
    facts: Number(db.prepare("SELECT count(*) n FROM passages WHERE scope='web'").get()!.n),
    conflicts: Number(
      db.prepare("SELECT count(*) n FROM passages WHERE scope IN (?, 'web') AND disputed").get(scope)!.n,
    ),
    results: search(db, scope, true, query, { offset }),
    events: db
      .prepare("SELECT * FROM journal WHERE scope IN (?, 'web') ORDER BY at DESC,id DESC LIMIT 12 OFFSET ?")
      .all(scope, offset)
      .map((e) => ({ at: Number(e.at), kind: String(e.kind), text: String(e.text).slice(0, 4000) })),
  }
}
