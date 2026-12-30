import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import { Notice, useAction, useLoad, useUi } from '../ui.js'
import { BackgroundPanel } from './BackgroundPanel.js'

export function StudyPanel({ roleId, expanded }: { roleId: string; expanded?: boolean }) {
  const { call, t, language } = useUi()
  const { data, error, refresh } = useLoad('study/' + roleId, () => call('studyStatus', { roleId }), 10_000)
  const [wait, setWait] = useState(false)
  const save = useAction()
  const study = useAction()
  if (!data?.topics) return <Notice>{error}</Notice>
  const configure = (enabled: boolean) => save.run(async () => {
    await call('configureStudy', { roleId, enabled })
    setWait(false)
    refresh()
  })
  const clear = () => save.run(async () => {
    await call('clearStudyHabits', { roleId })
    refresh()
  })
  const start = () => study.run(async () => {
    setWait(false)
    setWait(!await call('studyNow', { roleId }))
    refresh()
  })
  const running = data.enabled && (study.busy || data.running)
  return (<>
    {expanded && <BackgroundPanel roleId={roleId} data={data} refresh={refresh} />}
    <section className="rt-study" aria-label={t('studyTitle')}>
      <label className="rt-study-switch">
        <input type="checkbox" checked={data.enabled} disabled={save.busy}
          onChange={e => configure(e.target.checked)} />
        {t('studyTitle')}
      </label>
      <small>{t('studyHint')}</small>
      <small>{t('studyOff')}</small>
      {data.enabled && (
        <>
          <div>
            <Button size="sm" variant="outline" disabled={running || save.busy}
              onClick={start}>{t('studyStart')}</Button>
          </div>
          <small role="status">{running ? t('studyBusy') : wait ? t('studyWait') :
            data.outcome ? [data.lastAt && new Date(data.lastAt).toLocaleString(), data.lastTopic,
              t(`study_${data.outcome}`)].filter(Boolean).join(' · ') : t('studyReady')}</small>
        </>
      )}
      {data.hasSignals && (
        <>
          <small>{data.focus.length ? t('studyFocus') + ' · ' +
            data.focus.map(f => f[language ?? 'zh']).join(' / ') : t('studyObserving')}</small>
          <div>
            <Button size="sm" variant="outline" disabled={save.busy} onClick={clear}>{t('studyClear')}</Button>
          </div>
        </>
      )}
      {data.topics.length > 0 && (
        <details>
          <summary>{t('studyTopics')} · {data.topics.length}</summary>
          <ol>{data.topics.map(topic => <li key={topic}>{topic}</li>)}</ol>
        </details>
      )}
      <Notice>{save.error || study.error || error}</Notice>
      {data.notes.length > 0 && <details><summary>{t('bgRecent')} · {data.notes.length}</summary>{data.notes.map(note => (
        <details key={note.topic + '\n' + note.fact}>
          <summary>{note.topic} · {note.fact.slice(0, 22)} · {note.disputed ? t('studyDisputed') : new Date(note.at).toLocaleDateString()}</summary>
          <p>{note.fact}</p>
          {note.conditions && <p>{note.conditions}</p>}
          {note.sources.map(s => <small key={s.url}>{s.evidence === 'pdf' ? 'PDF · ' + s.page :
            s.evidence === 'page' ? t('bgPage') : t('bgSnippet')} · {s.quote} · {s.url}</small>)}
          {note.previous && <small>{t('studyPrevious')} · {note.previous.fact}</small>}
        </details>
      ))}</details>}
    </section>
    </>
  )
}
