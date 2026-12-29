import { randomUUID } from 'node:crypto'
import type { IndexRecord, Input } from '../../shared/index.js'
import type { ActivityItem, ActivitySummary } from '../../shared/activity.js'
import type { Discussion } from '../../shared/exchange.js'
import type { StudyEvent, StudyNote, StudyRecord } from '../../shared/study.js'
import type { Index } from '../storage/index.js'
import { digest } from '../role-store/markdown.js'

// Old profiles have only the latest note. Do not invent a review or a correction time.
function history(row: StudyRecord): StudyEvent[] {
  return row.history ?? row.notes.map(n => ({
    id: digest(JSON.stringify([n.topic, n.at, n.fact])), at: n.at, topic: n.topic,
    outcome: n.disputed ? 'disputed' : 'snapshot', fact: n.fact, previous: n.previous?.fact, sources: n.sources,
  }))
}

export function recordStudy(row: StudyRecord, topic: string, result: StudyRecord['outcome'], note?: StudyNote) {
  if (result !== 'learned' && result !== 'reviewed' && result !== 'corrected' && result !== 'uncertain')
    return row.history
  const entry: StudyEvent = {
    id: randomUUID(), at: Date.now(), topic, outcome: note?.disputed ? 'disputed' : result,
    fact: note?.fact, previous: result === 'corrected' ? note?.previous?.fact : undefined, sources: note?.sources,
  }
  return [entry, ...history(row)].slice(0, 32)
}

function items(study: StudyRecord | undefined, discussions: Discussion[], prefs?: IndexRecord<'role_activity'>) {
  const read = new Set(prefs?.read)
  const events: ActivityItem[] = [
    ...(study ? history(study) : []).map(e => ({ ...e, kind: 'study' as const, unread: !read.has(e.id) })),
    ...discussions.filter(d => d.status === 'completed').sort((a, b) => b.at - a.at).slice(0, 12)
      .map(d => ({ ...d, kind: 'exchange' as const, unread: !read.has(d.id) })),
  ]
  return events.sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
}

// Poll only opaque revisions and counts. The UI fetches content for the selected role on change.
export function activityIndex(index: Index): ActivitySummary[] {
  const studies = new Map(index.study.list().map(r => [r.roleId, r]))
  const settings = new Map(index.activity.list().map(r => [r.roleId, r]))
  const groups = new Map<string, Discussion[]>()
  for (const d of index.discussions.list()) {
    for (const id of [d.from, d.to]) {
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id)!.push(d)
    }
  }
  return [...new Set([...studies.keys(), ...settings.keys(), ...groups.keys()])].map(roleId => {
    const prefs = settings.get(roleId)
    const visible = prefs?.visible ?? true
    const events = visible ? items(studies.get(roleId), groups.get(roleId) ?? [], prefs) : []
    return { roleId, visible, unread: events.filter(e => e.unread).length,
      revision: digest(JSON.stringify(events.map(e => [e.id, e.unread, e.kind === 'study' && e.outcome]))) }
  })
}

export function roleActivity(index: Index, roleId: string) {
  const prefs = index.activity.get(roleId)
  if (prefs?.visible === false) return []
  return items(index.study.get(roleId), index.discussions.list().filter(d => d.from === roleId || d.to === roleId), prefs)
}

export async function updateActivity(index: Index, input: Input<'updateActivity'>) {
  const { roleId } = input
  const prior = index.activity.get(roleId) ?? { visible: true, read: [] }
  // A newer event may have arrived since the offline summary was displayed.
  const read = new Set([...prior.read, ...(input.read ?? [])])
  await index.activity.put({ roleId, visible: input.visible ?? prior.visible,
    read: input.read && prior.visible ? roleActivity(index, roleId).filter(e => read.has(e.id)).map(e => e.id) : prior.read })
}
