import type { DatabaseSync } from 'node:sqlite'
import type { KnowledgeHit } from '../../shared/background.js'
import type { StudyNote } from '../../shared/study.js'
import { words } from './storage.js'

export function search(db: DatabaseSync, scope: string, web: boolean, query: string, options: {
  recall?: boolean; limit?: number; offset?: number
} = {}): KnowledgeHit[] {
  const tokens = words(query).slice(0, 36)
  if (!tokens.length && query.trim()) return []
  const expression = tokens.map(t => '"' + t + '"').join(' OR ')
  const rows = db.prepare(`SELECT p.*, (SELECT min(path) FROM docs d WHERE d.hash=p.hash AND d.scope=p.scope) AS source
    FROM passages p ${expression ? 'JOIN terms ON terms.rowid=p.id' : ''}
    WHERE (p.scope=? OR (p.scope='web' AND ?)) ${options.recall ? 'AND NOT p.disputed' : ''}
    ${expression ? 'AND terms MATCH ? ORDER BY bm25(terms),' : 'ORDER BY'} p.checked DESC,p.id DESC LIMIT ? OFFSET ?`)
    .all(scope, Number(web), ...expression ? [expression] : [], options.limit ?? 12, options.offset ?? 0)
  return rows.map(r => {
    const note = r.detail ? JSON.parse(String(r.detail)) as StudyNote : undefined
    return {
      kind: note ? 'web' : 'local', location: String(r.location), checked: Number(r.checked),
      source: note ? note.sources.map(s => s.url).join(' · ') : String(r.source),
      disputed: !!r.disputed, revision: String(r.hash),
      text: note ? [note.fact, note.conditions, ...note.sources.map(s =>
        '[' + (s.evidence ?? 'snippet') + (s.page ? ' ' + s.page : '') + '] ' + s.quote)].filter(Boolean).join('\n') : String(r.body),
    }
  })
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
