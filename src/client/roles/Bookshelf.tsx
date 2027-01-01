import { useState, type ReactNode } from 'react'
import type { Background } from '../../shared/background.js'
import { useUi, useLoad, Notice } from '../ui.js'

type Settings = NonNullable<Background['reading']>
export function Bookshelf({
  roleId,
  revision,
  settings,
  edit,
  disabled,
  run,
  children,
}: {
  roleId: string
  revision: string
  settings: Settings
  edit(settings: Settings): void
  disabled: boolean
  run(hash: string, review: boolean): void
  children: ReactNode
}) {
  const { call, t } = useUi()
  const [offset, move] = useState(0)
  const [book, select] = useState<string>()
  const [notesOffset, page] = useState(0)
  const { data, error } = useLoad(
    JSON.stringify([roleId, book, offset, notesOffset]),
    () => call('roleBooks', { roleId, book, offset, notesOffset }),
    0,
    revision,
  )
  const current = data?.books?.find((b) => b.hash === data.selected)
  const change = (hash?: string) => {
    select(hash)
    page(0)
  }
  const pager = (start: number, step: number, total: number, set: (n: number) => void) =>
    (total > step || start > 0) && (
      <div className="rt-inline">
        <button disabled={!start} onClick={() => set(Math.max(0, start - step))}>
          {t('bgPrev')}
        </button>
        <small>
          {start / step + 1} / {Math.max(1, Math.ceil(total / step))}
        </small>
        <button disabled={start + step >= total} onClick={() => set(start + step)}>
          {t('bgMore')}
        </button>
      </div>
    )
  return (
    <section className="rt-bg-block rt-shelf">
      <div className="rt-bg-heading">
        <h4>{t('bookShelf')}</h4>
        <span data-working={settings.enabled}>{settings.enabled ? t('bgEnabled') : t('bgPaused')}</span>
      </div>
      <label className="rt-bg-toggle">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(e) =>
            edit({ ...settings, enabled: e.target.checked, online: settings.online && e.target.checked })
          }
        />
        {t('bookRead')}
      </label>
      <small>{t('bookHint')}</small>
      {settings.enabled && (
        <>
          <label>
            {t('bookPace')}
            <input
              type="number"
              min={1}
              max={1440}
              value={settings.minutes || ''}
              onChange={(e) => edit({ ...settings, minutes: Number(e.target.value) })}
            />
          </label>
          <label className="rt-bg-toggle">
            <input
              type="checkbox"
              checked={settings.online}
              onChange={(e) => edit({ ...settings, online: e.target.checked })}
            />
            {t('bookOnline')}
          </label>
          <small>{t('bookOnlineHint')}</small>
          {children}
        </>
      )}
      <Notice>{error}</Notice>
      {data?.total === 0 && <small>{t('bookEmpty')}</small>}
      {!!data?.total && (
        <>
          <div className="rt-metrics">
            <span>
              <strong>
                {data.finished}/{data.total}
              </strong>
              <small>{t('bookCount')}</small>
            </span>
            <span>
              <strong>{data.mastered}</strong>
              <small>{t('bookMastered')}</small>
            </span>
            <span>
              <strong>{data.due}</strong>
              <small>{t('bookDue')}</small>
            </span>
          </div>
          <small>
            {t('bookProgress')} · {data.studied} / {data.units}　{t('bookExplain')}
          </small>
          <label>
            {t('bookSelect')}
            <select value={current?.hash ?? ''} onChange={(e) => change(e.target.value)}>
              {data.books.map((b) => (
                <option key={b.hash} value={b.hash}>
                  {b.path} · {b.studied}/{b.units}
                </option>
              ))}
            </select>
          </label>
          {pager(offset, 12, data.total, (n) => {
            move(n)
            change()
          })}
          {current && (
            <article key={current.hash}>
              <div className="rt-book-card">
                <span className="rt-book-spine" aria-hidden="true">
                  {current.path.split('.').pop()?.toUpperCase()}
                </span>
                <div>
                  <b>{current.path}</b>
                  <progress aria-label={t('bookProgress')} value={current.studied} max={current.units} />
                  <small>
                    {Math.floor((current.studied * 100) / current.units)}% · {current.studied}/{current.units}{' '}
                    · {t('bookMastered')} {current.mastered}
                  </small>
                </div>
              </div>
              <small>
                {t(current.studied === current.units ? 'bookDone' : 'bookNext')} · {current.location}
              </small>
              {settings.enabled && (
                <div className="rt-inline">
                  <button
                    disabled={disabled || current.studied === current.units}
                    onClick={() => {
                      page(0)
                      run(current.hash, false)
                    }}
                  >
                    {t('bookStart')}
                  </button>
                  <button disabled={disabled || !current.studied} onClick={() => run(current.hash, true)}>
                    {t('bookReview')}
                  </button>
                </div>
              )}
              {current.overview && (
                <details>
                  <summary>{t('bookOverview')}</summary>
                  <p>{current.overview}</p>
                </details>
              )}
              {!!data.conflicts.length && (
                <details className="rt-book-alert">
                  <summary>{t('bookWarning')}</summary>
                  {data.conflicts.map((c, i) => (
                    <p key={i}>
                      {c.label} · {c.value}
                      <small>
                        {c.path} · {c.location}
                      </small>
                    </p>
                  ))}
                </details>
              )}
              {!!current.studied && (
                <h4>
                  {t('bookNotes')} · {current.studied}
                </h4>
              )}
              {data.notes.map(({ seq, note, reviews, due, streak, peer }) => (
                <details key={seq}>
                  <summary>
                    {streak >= 2 ? '✓ ' : ''}
                    {seq} · {note.points[0].location}
                  </summary>
                  <p>{note.summary}</p>
                  {note.points.map((p, i) => (
                    <div key={i}>
                      <p>{p.fact}</p>
                      <blockquote>
                        {p.quote}
                        <small>
                          {current.path} · {p.location}
                        </small>
                      </blockquote>
                    </div>
                  ))}
                  {note.comparison && (
                    <div className="rt-book-alert">
                      <b>{t('bookWarning')}</b>
                      <p>{note.comparison.reason}</p>
                      <blockquote>
                        {note.comparison.quote}
                        <small>
                          {peer} · {note.comparison.location}
                        </small>
                      </blockquote>
                    </div>
                  )}
                  {note.update && (
                    <div className="rt-book-web">
                      <b>
                        {t('bookWeb')} · {t(`book_${note.update.state}`)}
                      </b>
                      <small>
                        {note.update.topic} · {new Date(note.update.at).toLocaleDateString()}
                      </small>
                      <p>{note.update.fact}</p>
                      {note.update.sources.map((s) => (
                        <blockquote key={s.url}>
                          {s.quote}
                          <small>
                            {s.url}
                            {s.page ? ' · p. ' + s.page : ''}
                          </small>
                        </blockquote>
                      ))}
                    </div>
                  )}
                  <small>
                    {t('bookReviews')} {reviews} · {t('bookReviewAt')} {new Date(due).toLocaleDateString()}
                  </small>
                </details>
              ))}
              {pager(notesOffset, 8, current.studied, page)}
            </article>
          )}
        </>
      )}
    </section>
  )
}
