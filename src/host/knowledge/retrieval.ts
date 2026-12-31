import type { DatabaseSync } from 'node:sqlite'
import type { KnowledgeHit } from '../../shared/background.js'
import type { StudyNote } from '../../shared/study.js'
import { recallQuery } from '../training/recall.js'
import { words } from './storage.js'

export function search(db: DatabaseSync, scope: string, web: boolean, query: string, options: {
  recall?: boolean; limit?: number; offset?: number
} = {}): KnowledgeHit[] {
  const match = recallQuery(query)
  const strict = match.codes.length > 0
  // Existing FTS rows split hyphens and may join a code to adjacent Chinese text.
  // Use prefix matches only as candidates. Check the full ID before counting a hit.
  const expression = strict
    ? match.codes.map(code => '(' + code.split(/[-_.]/).slice(0, 6).map(part => '"' + part + '"*').join(' AND ') + ')').join(' OR ')
    : (options.recall ? match.terms : words(query)).slice(0, 36).map(t => '"' + t + '"').join(' OR ')
  if (!expression && query.trim()) return []
  const limit = options.limit ?? 12
  if (limit <= 0) return []
  const offset = options.offset ?? 0
  let skip = strict ? offset : 0
  const stmt = db.prepare(`SELECT p.*, (SELECT min(path) FROM docs d WHERE d.hash=p.hash AND d.scope=p.scope) AS source
    FROM passages p ${expression ? 'JOIN terms ON terms.rowid=p.id' : ''}
    WHERE (p.scope=? OR (p.scope='web' AND ?)) ${options.recall ? 'AND NOT p.disputed' : ''}
    ${expression ? 'AND terms MATCH ? ORDER BY bm25(terms),' : 'ORDER BY'} p.checked DESC,p.id DESC
    ${strict ? '' : 'LIMIT ? OFFSET ?'}`)
  const args = [scope, Number(web), ...expression ? [expression] : [], ...strict ? [] : [limit, offset]]
  const hits: KnowledgeHit[] = []
  for (const r of stmt.iterate(...args)) {
    if (strict && !match.score(String(r.body), String(r.location))) continue
    if (skip > 0) { skip--; continue }
    const note = r.detail ? JSON.parse(String(r.detail)) as StudyNote : undefined
    const body = String(r.body)
    const excerpt = strict && options.recall && !note
      ? body.split(/\r?\n/).filter(line => match.score(line, String(r.location))).join('\n')
      : body
    hits.push({
      kind: note ? 'web' : 'local', location: String(r.location), checked: Number(r.checked),
      source: note ? note.sources.map(s => s.url).join(' · ') : String(r.source),
      disputed: !!r.disputed, revision: String(r.hash),
      text: note ? [note.fact, note.conditions, ...note.sources.map(s =>
        '[' + (s.evidence ?? 'snippet') + (s.page ? ' ' + s.page : '') + '] ' + s.quote)].filter(Boolean).join('\n') : excerpt,
    })
    if (hits.length >= limit) break
  }
  return hits
}

export function page(db: DatabaseSync, scope: string, query: string, offset = 0) {
  const stats = db.prepare(`SELECT count(*) documents,count(DISTINCT CASE WHEN error IS NULL THEN hash END) AS n,
    count(error) unreadable FROM docs WHERE scope=?`).get(scope)!
  return {
    documents: Number(stats.documents), unique: Number(stats.n), unreadable: Number(stats.unreadable),
    facts: Number(db.prepare("SELECT count(*) n FROM passages WHERE scope='web'").get()!.n),
    conflicts: Number(db.prepare("SELECT count(*) n FROM passages WHERE scope IN (?, 'web') AND disputed").get(scope)!.n),
    results: search(db, scope, true, query, { offset }),
    events: db.prepare("SELECT * FROM journal WHERE scope IN (?, 'web') ORDER BY at DESC,id DESC LIMIT 12 OFFSET ?")
      .all(scope, offset).map(e => ({ at: Number(e.at), kind: String(e.kind), text: String(e.text).slice(0, 4000) })),
  }
}
