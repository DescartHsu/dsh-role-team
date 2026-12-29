import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { SessionReference } from '@deepseek-ai/dsh-api-session-controller/client'
import { needsReview, type ActivityItem, type ActivitySummary } from '../../shared/activity.js'
import { Notice, useAction, useLoad, useUi, type Ui } from '../ui.js'
import { RoleAvatar } from './RoleAvatar.js'

const Library = createContext<{ rows: Map<string, ActivitySummary>; refresh(): void } | null>(null)
export function ActivityProvider({ children }: { children: ReactNode }) {
  const { call } = useUi()
  const index = useLoad('activity-index', () => call('activityIndex', {}), 12000)
  useEffect(() => {
    const resume = () => { if (!document.hidden) index.refresh() }
    document.addEventListener('visibilitychange', resume)
    return () => document.removeEventListener('visibilitychange', resume)
  }, [index.refresh])
  const rows = useMemo(() => new Map((Array.isArray(index.data) ? index.data : []).map(row => [row.roleId, row])), [index.data])
  return <Library.Provider value={{ rows, refresh: index.refresh }}>{children}</Library.Provider>
}

export function ActivityBadge({ roleId }: { roleId: string }) {
  const count = useContext(Library)?.rows.get(roleId)?.unread
  const { t } = useUi()
  return count ? <span className="rt-activity-count" title={t('activityUnread')}>{count}</span> : null
}

export function ActivityToggle({ roleId }: { roleId: string }) {
  const library = useContext(Library)
  const { t, call } = useUi()
  const save = useAction()
  if (!library) return null
  const visible = library.rows.get(roleId)?.visible ?? true
  return <section className="rt-study">
    <label className="rt-study-switch">
      <input type="checkbox" checked={visible} disabled={save.busy}
        onChange={() => save.run(async () => {
          await call('updateActivity', { roleId, visible: !visible })
          library.refresh()
        })} />
      {t('activityVisible')}
    </label>
    <small>{t('activityHint')}</small><Notice>{save.error}</Notice>
  </section>
}

type Filter = 'activityAll' | 'activityChat' | 'activityStudy' | 'activityExchange' | 'activityReview' | 'activityRecent'
const filters: Filter[] = ['activityAll', 'activityChat', 'activityStudy', 'activityExchange', 'activityReview']
const empty: ActivityItem[] = []
type Actions = { read(ids: string[]): void; follow(item: ActivityItem): void }
const Turns = createContext<(Actions & { byTurn: Map<number, ActivityItem[]>; sessionId: string }) | null>(null)

// DSH owns the transcript. This slot is scoped to one visible training session.
export function ActivityTail({ turn, sessionId }: { turn: number; sessionId: string }) {
  const ctx = useContext(Turns)
  if (!ctx || ctx.sessionId !== sessionId) return null
  return <Cards items={ctx.byTurn.get(turn) ?? empty} actions={ctx} />
}

export function followUp(item: ActivityItem, t: Ui['t']) {
  const quoted = item.kind === 'exchange'
    ? { from: item.sender, to: item.recipient, question: item.question, answer: item.answer,
        conclusion: item.conclusion, check: item.check }
    : { topic: item.topic, fact: item.fact, previous: item.previous, outcome: item.outcome }
  return t('activityPrompt') + '\n' + JSON.stringify(quoted)
}

type Props = { roleId: string; reference: SessionReference; children: ReactNode }
export function ActivityTimeline({ roleId, reference, children }: Props) {
  const library = useContext(Library)
  const { call, t, appendTrainingDraft } = useUi()
  const summary = library?.rows.get(roleId)
  const visible = summary?.visible
  const load = useLoad('activity/' + roleId, () => visible ? call('roleActivity', { roleId }) : Promise.resolve(empty),
    0, visible ? summary.revision : 'hidden')
  const items = visible && Array.isArray(load.data) ? load.data : empty
  const [filter, setFilter] = useState<Filter>('activityAll')
  const [unreadAtOpen, setUnreadAtOpen] = useState<string[]>([])
  const [error, setError] = useState('')
  const mode = items.length ? filter : 'activityAll'
  const source = reference.binding.eventSource
  const watchTurns = items.length > 0 && mode === 'activityAll'
  const boundaries = () => {
    if (!watchTurns) return ''
    const entries = source.getSnapshot().entries
    const first = entries?.[0]?.event.seq
    const last = entries?.findLast(e => e.event.type === 'turn/start')?.event.seq
    return String(first) + '/' + last
  }
  // DSH stores listeners on the event source instance. React calls a bare subscribe without a receiver.
  const subscribe = useCallback((listener: () => void) =>
    watchTurns ? source.subscribe(listener) : () => {}, [source, watchTurns])
  const range = useSyncExternalStore(subscribe, boundaries, boundaries)
  const { byTurn, earlier, hasTurns } = useMemo(() => {
    const byTurn = new Map<number, ActivityItem[]>()
    const earlier: ActivityItem[] = []
    const starts = range ? (source.getSnapshot().entries ?? []).flatMap(({ event }) =>
      event.type === 'turn/start' ? [{ turn: event.data.turn, time: event.time }] : []) : []
    if (mode === 'activityAll') {
      for (const item of items) {
        const anchor = starts.findLast(s => s.time <= item.at)
        if (!anchor) earlier.push(item)
        else {
          if (!byTurn.has(anchor.turn)) byTurn.set(anchor.turn, [])
          byTurn.get(anchor.turn)!.push(item)
        }
      }
    }
    return { byTurn, earlier, hasTurns: starts.length > 0 }
  }, [items, range, source, mode])
  const actions: Actions = {
    read(ids) {
      setError('')
      void call('updateActivity', { roleId, read: ids }).then(() => library?.refresh())
        .catch(() => setError(t('activityReadError')))
    },
    follow(item) {
      try {
        if (!appendTrainingDraft?.(reference.binding, followUp(item, t))) throw Error()
        setFilter('activityAll')
        setError('')
      } catch { setError(t('draftUnavailable')) }
    },
  }
  const unread = items.filter(item => item.unread)
  const changes = unread.filter(needsReview).length
  const exchanges = unread.filter(i => i.kind === 'exchange').length
  const onlyActivity = mode !== 'activityAll' && mode !== 'activityChat'
  const selected = items.filter(item => {
    switch (mode) {
      case 'activityReview': return needsReview(item)
      case 'activityRecent': return unreadAtOpen.includes(item.id) || item.unread
      case 'activityStudy': return item.kind === 'study'
      case 'activityExchange': return item.kind === 'exchange'
      default: return false
    }
  })
  return <Turns.Provider value={{ ...actions, byTurn, sessionId: reference.sessionId }}>
    {(!!items.length || visible && load.error) && <div className="rt-timeline">
      <div className="rt-timeline-tabs" role="group" aria-label={t('activityTitle')}>
        {filters.map(f => <button type="button" key={f} aria-pressed={mode === f} onClick={() => setFilter(f)}>{t(f)}</button>)}
      </div>
      {mode !== 'activityChat' && !!unread.length && <div className="rt-away">
        <button type="button" aria-pressed={mode === 'activityRecent'}
          onClick={() => {
            setUnreadAtOpen(unread.map(i => i.id))
            setFilter(mode === 'activityRecent' ? 'activityAll' : 'activityRecent')
          }}>
          {t('activityUnread')} {unread.length}
          {!!(unread.length - exchanges) && <> · {t('activityStudy')} {unread.length - exchanges}</>}
          {!!exchanges && <> · {t('activityExchange')} {exchanges}</>}
          {!!changes && <b> · {t('activityAmong')} {changes}</b>}
        </button>
        <button type="button" onClick={() => actions.read(unread.map(i => i.id))}>{t('activityRead')}</button>
      </div>}
      <Notice>{error || load.error}</Notice>
      {onlyActivity && <div className="rt-timeline-scroll" key={mode}>
        {mode === 'activityRecent' && <div className="rt-away">
          <strong>{t('activityRecent')}</strong>
          <button type="button" onClick={() => setFilter('activityAll')}>{t('back')}</button>
        </div>}
        {selected.length ? <Cards items={selected.slice().reverse()} actions={actions} /> : <small>{t('activityEmpty')}</small>}
      </div>}
      {mode === 'activityAll' && !!earlier.length && <div className="rt-timeline-scroll">
        {hasTurns ? <details><summary>{t('activityEarlier')} · {earlier.length}</summary>
          <Cards items={earlier} actions={actions} /></details>
          : <Cards items={earlier.slice().reverse()} actions={actions} />}
      </div>}
    </div>}
    {children}
  </Turns.Provider>
}

function Cards({ items, actions }: { items: ActivityItem[]; actions: Actions }) {
  const { t } = useUi()
  return items.map(item => {
    const exchange = item.kind === 'exchange'
    const state = exchange ? item.check && t(`exchange_${item.check}`)
      : item.outcome === 'snapshot' ? t('activitySnapshot') : item.outcome === 'disputed' ? t('studyDisputed')
      : t(`study_${item.outcome}`)
    const sources = exchange ? [item.shared?.source, item.evidence].filter(s => !!s) : item.sources ?? []
    return <details className="rt-event" key={item.id} data-unread={item.unread || undefined}
      data-review={needsReview(item) || undefined}
      onToggle={e => { if (e.currentTarget.open && item.unread) actions.read([item.id]) }}>
      <summary>
        <span className="rt-event-meta">
          {exchange ? <>
            <RoleAvatar roleId={item.from} name={item.sender} />{item.sender} → <RoleAvatar roleId={item.to} name={item.recipient} />{item.recipient}
            <small>{t(item.automatic ? 'activityAuto' : 'exchangeManual')}</small>
          </> : <strong>{item.topic}</strong>}
          <time dateTime={new Date(item.at).toISOString()}>{new Date(item.at).toLocaleString()}</time>
        </span>
        <span className="rt-event-preview">{exchange ? item.question : item.fact}</span>
        {state && <small>{state}</small>}
      </summary>
      {exchange ? <>
        {item.shared && <p>{item.shared.fact}</p>}
        <p><b>{item.recipient}</b> · {item.answer}</p>
        <p><b>{item.sender} · {t('exchangeReview')}</b> · {item.conclusion}</p>
      </> : item.previous && <p><b>{t('studyPrevious')}</b> · {item.previous}</p>}
      {sources.map((s, i) => <p key={i}>
        {s.quote} · <a href={s.url} target="_blank" rel="noopener noreferrer" title={s.url}>{t('activitySource')} {i + 1} ↗</a>
      </p>)}
      <button type="button" onClick={() => actions.follow(item)}>{t('activityFollow')}</button>
    </details>
  })
}
