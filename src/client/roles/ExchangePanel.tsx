import { RoleAvatar } from './RoleAvatar.js'
import { useState } from 'react'
import { Button } from '@deepseek-ai/dsh-client-ui-primitives'
import type { ExchangeResult } from '../../shared/exchange.js'
import { Notice, useAction, useLoad, useUi } from '../ui.js'

export function ExchangePanel({ roleId }: { roleId: string }) {
  const { call, t } = useUi()
  const { data, error, refresh } = useLoad('exchange/' + roleId, () => call('exchangeStatus', { roleId }), 8000)
  const [peerId, setPeer] = useState('')
  const [question, setQuestion] = useState('')
  const [result, setResult] = useState<ExchangeResult>()
  const save = useAction()
  const run = useAction()
  if (!data?.peers) return <Notice>{error}</Notice>
  const { enabled, automatic, dailyLimit, peers, available, history } = data
  const configure = (patch: Partial<Pick<typeof data, 'enabled' | 'automatic' | 'dailyLimit'>>) =>
    save.run(async () => {
      await call('configureExchange', { roleId, enabled, automatic, dailyLimit, ...patch })
      setResult(undefined)
      refresh()
    })
  const send = () => run.run(async () => {
    setResult(undefined)
    const outcome = await call('exchangeNow', {
      roleId, ...(peerId && { peerId }), ...(question.trim() && { question: question.trim() }),
    })
    if (outcome === 'completed') setQuestion('')
    setResult(outcome)
    refresh()
  })
  const busy = run.busy || data.running
  const missing = peerId && !peers.some(p => p.id === peerId)
  return (
    <section className="rt-study rt-exchange" aria-label={t('exchangeTitle')}>
      <label className="rt-study-switch">
        <input type="checkbox" checked={enabled} disabled={save.busy}
          onChange={e => configure({ enabled: e.target.checked, automatic: false })} />
        {t('exchangeTitle')}
      </label>
      <small>{t('exchangeHint')}</small>
      {enabled && (
        <>
          <label className="rt-study-switch">
            <input type="checkbox" checked={automatic} disabled={save.busy}
              onChange={e => configure({ automatic: e.target.checked })} />
            {t('exchangeAuto')}
          </label>
          <small>{t('exchangeAutoHint')}</small>
          <label>{t('exchangeLimit')}
            <select value={dailyLimit} disabled={save.busy || busy}
              onChange={e => configure({ dailyLimit: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <small>{t('exchangeRemaining')} · {available} / {dailyLimit}</small>
          {!peers.length ? <small>{t('exchangeEmpty')}</small> : (
            <>
              <label>{t('exchangePeer')}
                <select value={peerId} disabled={busy} onChange={e => setPeer(e.target.value)}>
                  <option value="">{t('exchangeChoose')}</option>
                  {missing && <option value={peerId} disabled>{t('exchange_unavailable')}</option>}
                  {peers.map(p => <option key={p.id} value={p.id}>{p.name}{p.automatic ? ' · ' + t('exchangeAuto') : ''}</option>)}
                </select>
              </label>
              <label>{t('exchangeQuestion')}
                <input type="text" maxLength={400} value={question} disabled={busy}
                  placeholder={t('exchangePlaceholder')} onChange={e => setQuestion(e.target.value)} />
              </label>
              <small>{t('exchangeCommand')}</small>
              <div>
                <Button size="sm" variant="outline" onClick={send}
                  disabled={busy || save.busy || !!missing || !available || question.trim().length === 1}>
                  {t('exchangeSend')}
                </Button>
              </div>
            </>
          )}
          {busy && <small role="status">{t('exchangeRunning')}</small>}
          {!busy && result && <small role="status">{t(`exchange_${result}`)}</small>}
        </>
      )}
      <Notice>{save.error || run.error || error}</Notice>
      {history.length > 0 && <strong>{t('exchangeHistory')}</strong>}
      {history.map((d, i) => (
        <details key={d.id}>
          <summary>
            {d.from && <RoleAvatar roleId={d.from} name={d.sender} />}{d.sender} → {d.to && <RoleAvatar roleId={d.to} name={d.recipient} />}{d.recipient} · {new Date(d.at).toLocaleString()}
          </summary>
          <small>{d.automatic ? t('exchangeAuto') : t('exchangeManual')} · {
            i === 0 && data.running ? t('exchangeRunning') : t(`exchange_${d.status}`)}</small>
          {d.shared && <p>{d.shared.fact}<small>{d.shared.source.quote} · {d.shared.source.url}</small></p>}
          {d.question && <p><b>{d.sender}</b> · {d.question}</p>}
          {d.answer && <p><b>{d.recipient}</b> · {d.answer}</p>}
          {d.evidence && <small>{d.evidence.quote} · {d.evidence.url}</small>}
          {d.conclusion && <p><b>{d.sender} · {t('exchangeReview')}</b> · {d.conclusion}</p>}
          {d.check && <small>{t(`exchange_${d.check}`)}</small>}
        </details>
      ))}
    </section>
  )
}
