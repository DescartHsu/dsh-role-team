import { useState } from 'react'
import type { RoleTeamRpc } from '../../shared/index.js'
import { background, defaultBackground, type Clock, type Background } from '../../shared/background.js'
import { Notice, useAction, useLoad, useUi } from '../ui.js'
import { Bookshelf } from './Bookshelf.js'
import { defaultReading } from '../../shared/reading.js'

type Status = Awaited<ReturnType<RoleTeamRpc['studyStatus']>>
const time = (at: number) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

const eventLabels = {
  reading: 'bookAct',
  document: 'bgUpdates', removed: 'bgRemoved', unreadable: 'bgUnread', revision: 'study_revision',
  evidence: 'bgOrigin', disputed: 'studyDisputed', learned: 'study_learned', corrected: 'study_corrected',
  uncertain: 'study_uncertain', reviewed: 'study_reviewed', interrupted: 'study_interrupted',
  noWeb: 'study_noWeb', noModel: 'study_noModel', noTopics: 'study_noTopics', report: 'study_report',
  success: 'bgJob_success', partial: 'bgJob_partial', noWorkspace: 'bgJob_noWorkspace',
  error: 'bgJob_error', missingModel: 'bgJob_missingModel', snapshot: 'activitySnapshot',
} as const

function JournalItem({ event }: { event: { kind: string; text: string; at: number } }) {
  const { t } = useUi()
  const label = eventLabels[event.kind as keyof typeof eventLabels]
  let text = event.text
  if (text.startsWith('{')) {
    try {
      const record = JSON.parse(text)
      const before = record.previous?.fact ?? (typeof record.previous === 'string' ? record.previous : undefined)
      text = [record.path, record.topic, record.fact, record.conditions,
        record.revision && t('bgRevision') + ' · ' + record.revision.slice(0, 12),
        before && t('studyPrevious') + ' · ' + before,
        ...record.sources?.map((s: { quote: string; url: string }) => s.quote + ' · ' + s.url) ?? [],
      ].filter(Boolean).join('\n') || text
    } catch { /* Older records can contain plain text. */ }
  }
  return <details><summary>{time(event.at)} · {label ? t(label) : event.kind}</summary>
    {text && <p>{text}</p>}
  </details>
}

function Timing({ clock, minutes, daily }: { clock?: Clock; minutes: number; daily?: boolean }) {
  const { t } = useUi()
  if (!clock?.lastAttemptAt) return null
  return <div className="rt-timing">
    <small>{t('bgAttempt')} · {time(clock.lastAttemptAt)}</small>
    {!!clock.lastSuccessAt && <small>{t('bgSuccess')} · {time(clock.lastSuccessAt)}</small>}
    {!!clock.failureCount && <small>{t('bgFailures')} · {clock.failureCount}</small>}
    {clock.nextRetryAt ? <small>{t('bgRetry')} · {time(clock.nextRetryAt)}</small>
      : !daily && clock.lastSuccessAt && <small title={t('bgNextHint')}>{t('bgNext')} · {time(clock.lastSuccessAt + minutes * 60000)}</small>}
  </div>
}

export function BackgroundPanel({ roleId, data, refresh }: { roleId: string; data: Status; refresh(): void }) {
  const { call, t } = useUi()
  const [draft, set] = useState<Background>()
  const [domains, setDomains] = useState<string>()
  const [message, setMessage] = useState('')
  const [pending, setPending] = useState('')
  const [confirm, ask] = useState(false)
  const [query, setQuery] = useState('')
  const [text, setText] = useState('')
  const [offset, offsetBy] = useState(0)
  const [view, select] = useState<'sources' | 'events'>('sources')
  const save = useAction(), run = useAction(), stop = useAction()
  const library = useLoad(JSON.stringify([roleId, query, offset, data.lastAttemptAt, data.runningTask, data.tasks]),
    () => call('roleKnowledge', { roleId, query, offset }))
  const stats = library.data
  const config = draft ?? data.background ?? defaultBackground
  const changed = !!draft || domains !== undefined
  const active = pending || data.runningTask
  const edit = (patch: Partial<Background>) => { set({ ...config, ...patch }); setMessage('') }
  const submit = () => save.run(async () => {
    const validated = background.safeParse({ ...config,
      domains: domains === undefined ? config.domains : domains.split(/[,，\s]+/).filter(Boolean),
    })
    if (!validated.success) throw new Error(t('bgInvalid'))
    await call('configureBackground', { roleId, settings: validated.data })
    set(undefined)
    setDomains(undefined)
    setMessage(t('bgSaved'))
    refresh()
  })
  const start = (task: string, book?: string, review?: boolean) => run.run(async () => {
    setMessage('')
    setPending(task)
    try {
      if (!await call('runBackground', { roleId, task, ...(book ? {book,review} : {}) })) setMessage(t('studyWait'))
    } finally {
      setPending('')
      refresh()
      library.refresh()
    }
  })
  const state = (id: string) => data.tasks?.find(task => task.id === id)
  function status(id: string, minutes: number) {
    const row = state(id)
    if (active === id) return <small role="status">{t('bgActive')}…</small>
    if (!row) return null
    return <>
      <small>{t(`bgJob_${row.result}`)}</small>
      <Timing clock={row} minutes={minutes} daily={!!config.jobs.find(j => j.id === id)?.dailyAt} />
      {row.summary && id !== 'index' && <p className="rt-report">{row.summary}</p>}
    </>
  }
  const invalid = changed || !!active || data.busy || save.busy
  const changeJob = (id: string, patch: Partial<Background['jobs'][number]>) =>
    edit({ jobs: config.jobs.map(j => j.id === id ? { ...j, ...patch } : j) })
  return <>
    <div className="rt-bg-heading">
      <h3>{t('bgTab')}</h3>
      <span role="status" data-working={!!active}>{active ? t('bgActive') : data.busy ? t('bgBusy') : t('bgIdle')}</span>
      {active && <button disabled={stop.busy} onClick={() => stop.run(async () => {
        await call('stopBackground', { roleId }); refresh()
      })}>{t('bgStop')}</button>}
    </div>
    <div className="rt-metrics">
      {([['bgFiles', stats?.documents], ['bgFacts', stats?.facts], ['bgConflicts', stats?.conflicts]] as const)
        .map(([key, n]) => <span key={key} data-warning={key === 'bgConflicts' && !!n || undefined}>
          <strong>{n ?? '–'}</strong><small>{t(key)}</small></span>)}
    </div>
    <section className="rt-bg-block">
      <label className="rt-bg-toggle"><input type="checkbox" checked={config.local}
        disabled={!data.hasWorkspace && !config.local} onChange={e => edit({ local: e.target.checked,
          ...e.target.checked ? {} : {reading:undefined} })} />{t('bgScan')}</label>
      <small>{t(data.hasWorkspace ? 'bgHint' : 'bgNeed')}</small>
      {config.local && <>
        <small>{t('bgUnique')} · {stats?.unique ?? '–'}　{t('bgUnreadable')} · {stats?.unreadable ?? '–'}</small>
        {status('index', config.scanMinutes)}
        <button disabled={invalid} onClick={() => start('index')}>{t('bgScanNow')}</button>
      </>}
    </section>
    {config.local && <Bookshelf roleId={roleId} settings={config.reading ?? defaultReading}
      revision={JSON.stringify([data.runningTask,data.tasks,data.background?.local])}
      edit={reading => edit({reading})} disabled={!!invalid}
      run={(book,review) => start('reading',book,review)}>
      {status('reading', config.reading?.minutes ?? defaultReading.minutes)}
      {state('reading')?.result === 'error' && <small>{t('bookReadFail')}</small>}
    </Bookshelf>}
    <details className="rt-bg-block">
      <summary>{t('bgSchedule')}</summary>
      <div className="rt-timing-grid">
        {([['idleMinutes', 'bgIdleMinutes', 0, 1440], ['studyMinutes', 'bgStudyMinutes', 15, 43200],
          ['scanMinutes', 'bgScanMinutes', 1, 1440], ['timeoutSeconds', 'bgTimeout', 30, 600]] as const)
          .map(([key, label, min, max]) => <label key={key}>{t(label)}
            <input type="number" min={min} max={max} value={Number.isNaN(config[key]) ? '' : config[key]}
              onChange={e => edit({ [key]: e.target.value === '' ? NaN : Number(e.target.value) })} /></label>)}
      </div>
      <label>{t('bgDomains')}<input value={domains ?? config.domains.join(', ')} placeholder="example.org"
        onChange={e => { setDomains(e.target.value); setMessage('') }} /></label>
      <small>{t('bgDomainHint')}</small>
      <small>{t('bgLimit')}</small>
      {data.enabled && <Timing clock={data} minutes={config.studyMinutes} />}
    </details>
    <section className="rt-bg-block">
      <h4>{t('bgJob')} · {config.jobs.length}</h4>
      <small>{t('bgJobHint')}</small>
      {config.jobs.map(job => <article key={job.id}>
        <label>{t('bgGoal')}<textarea rows={2} value={job.goal} maxLength={480} placeholder={t('bgGoalPlaceholder')}
          onChange={e => changeJob(job.id, { goal: e.target.value })} /></label>
        <label className="rt-bg-toggle"><input type="checkbox" checked={job.dailyAt !== undefined}
          onChange={e => changeJob(job.id, { dailyAt: e.target.checked ? '09:00' : undefined })} />{t('bgDaily')}</label>
        {job.dailyAt !== undefined ? <label>{t('bgScheduleAt')}<input type="time" value={job.dailyAt}
          onChange={e => changeJob(job.id, { dailyAt: e.target.value })} /></label> :
          <label>{t('bgInterval')}<input type="number" min={15} max={43200} value={job.minutes || ''}
            onChange={e => changeJob(job.id, { minutes: Number(e.target.value) })} /></label>}
        <label className="rt-bg-toggle"><input type="checkbox" checked={job.enabled}
          onChange={e => changeJob(job.id, { enabled: e.target.checked })} />{t('bgEnabled')}</label>
        {status(job.id, job.minutes)}
        <div className="rt-inline">
          <button type="button" disabled={invalid || !job.enabled || !config.local && !data.enabled}
            onClick={() => start(job.id)}>{t('bgRun')}</button>
          <button className="rt-destructive" onClick={() => edit({ jobs: config.jobs.filter(j => j.id !== job.id) })}>{t('bgDelete')}</button>
        </div>
      </article>)}
      <button disabled={config.jobs.length >= 12} onClick={() => edit({ jobs: [...config.jobs, {
        id: 'job-' + crypto.getRandomValues(new Uint32Array(3)).join('-'), enabled: true, minutes: 1440, goal: '',
      }] })}>＋ {t('bgAdd')}</button>
    </section>
    {changed && <div className="rt-bg-actions">
      <button disabled={save.busy} onClick={() => { set(undefined); setDomains(undefined); setMessage('') }}>{t('cancel')}</button>
      <button className="rt-primary" disabled={save.busy} onClick={submit}>{t('save')}</button>
    </div>}
    {message && <small role="status">{message}</small>}
    <Notice>{save.error || stop.error || run.error || library.error}</Notice>
    <section className="rt-bg-block rt-library-browser">
      <div className="rt-inline">
        {(['sources', 'events'] as const).map(v => <button key={v} aria-pressed={view === v}
          onClick={() => { select(v); offsetBy(0) }}>{t(v === 'sources' ? 'bgLibrary' : 'bgEvents')}</button>)}
      </div>
      {view === 'sources' && <>
        <form className="rt-inline" onSubmit={event => {
          event.preventDefault(); offsetBy(0); setQuery(text.trim()); library.refresh()
        }}>
          <input type="search" value={text} placeholder={t('bgFind')} aria-label={t('bgFind')} maxLength={240}
            onChange={e => setText(e.target.value)} />
          <button>{t('bgSearch')}</button>
        </form>
        <small>{t('bgKnowledgeHint')}</small>
        {stats?.results.map((item, i) => <details key={i + item.revision}>
          <summary>{item.disputed && '⚠ '}{item.kind === 'web' ? item.location : item.source + ' · ' + item.location}</summary>
          <small>{time(item.checked)} · {item.revision.slice(0, 12)}</small>
          <p>{item.text}</p>
          {item.kind === 'web' && <small>{item.source}</small>}
        </details>)}
      </>}
      {view === 'events' && stats?.events.map((event, i) => <JournalItem key={i + event.kind} event={event} />)}
      {stats && !stats[view === 'events' ? 'events' : 'results'].length && <small>{t('bgNothing')}</small>}
      <div className="rt-inline">
        <button disabled={!offset} onClick={() => offsetBy(offset - 12)}>{t('bgPrev')}</button>
        <small>{1 + offset / 12}</small>
        <button disabled={stats?.[view === 'events' ? 'events' : 'results'].length !== 12}
          onClick={() => offsetBy(offset + 12)}>{t('bgMore')}</button>
      </div>
      {confirm && <small>{t('bgConfirm')}</small>}
      <div className="rt-inline">
        {confirm && <button onClick={() => ask(false)}>{t('cancel')}</button>}
        <button disabled={save.busy || !!active} className="rt-destructive" onClick={() => {
          if (!confirm) return ask(true)
          void save.run(async () => {
            await call('clearRoleKnowledge', { roleId })
            ask(false); set(undefined); setDomains(undefined); offsetBy(0); setMessage(''); refresh(); library.refresh()
          })
        }}>{t('bgClear')}</button>
      </div>
    </section>
  </>
}
