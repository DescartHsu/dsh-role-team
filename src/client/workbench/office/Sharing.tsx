import { useEffect, useRef, useState } from 'react'
import qr from 'qrcode-generator'
import type { LiveCommand, LiveNote, OfficeControl } from '../../../shared/office-live.js'
import type { Ui } from '../../ui.js'

export type Manage = (command: LiveCommand) => Promise<OfficeControl>
type T = Ui['t']

function Invite({ url, t }: { url: string; t: T }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const [copied, copy] = useState(false)
  useEffect(() => {
    const code = qr(0, 'M')
    code.addData(url)
    code.make()
    const node = canvas.current!
    const cells = code.getModuleCount()
    node.width = node.height = (cells + 8) * 5
    const ctx = node.getContext('2d')
    if (!ctx) return
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, node.width, node.height)
    ctx.fillStyle = '#102133'
    for (let r = 0; r < cells; r++)
      for (let c = 0; c < cells; c++) if (code.isDark(r, c)) ctx.fillRect(20 + 5 * c, 20 + 5 * r, 5, 5)
  }, [url])
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <canvas className="rt-live-qr" ref={canvas} aria-label={t('liveInvite')} />
      <small>{t('liveHint')}</small>
      <input
        ref={input}
        readOnly
        value={url}
        aria-label={t('liveCopy')}
        onClick={(e) => e.currentTarget.select()}
      />
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(url)
            copy(true)
          } catch {
            input.current?.select()
          }
        }}
      >
        {t(copied ? 'liveCopied' : 'liveCopy')}
      </button>
    </>
  )
}

export function Sharing({
  manage,
  t,
  entry,
  done,
}: {
  manage: Manage
  t: T
  entry?: LiveNote
  done(): void
}) {
  const [control, set] = useState<OfficeControl>()
  const [message, notify] = useState('')
  const [busy, lock] = useState(false)
  const [names, allow] = useState(false)
  const [excerpts, permit] = useState(false)
  const [site, edit] = useState<string>()
  const [sent, mark] = useState(false)
  const ticket = useRef(0)
  const pending = useRef(false)
  const room = control?.room
  async function send(cmd: LiveCommand) {
    if (pending.current) return
    const n = ++ticket.current
    const action = cmd.type !== 'status'
    if (action) {
      pending.current = true
      lock(true)
      notify('')
    }
    try {
      const value = await manage(cmd)
      if (n !== ticket.current) return
      if (!value.error || !action) set(value)
      if (value.error)
        notify(
          t(
            (
              {
                access: 'liveAccess',
                invalid: 'liveInvalid',
                expired: 'liveExpired',
                unavailable: 'liveMissing',
                full: 'liveFull',
              } as const
            )[value.error],
          ),
        )
      else if (cmd.type === 'share') mark(true)
      else if (!action) notify((old) => (old === t('liveError') ? '' : old))
    } catch {
      if (n === ticket.current) notify(t('liveError'))
    } finally {
      if (action) {
        pending.current = false
        lock(false)
      }
    }
  }
  useEffect(() => {
    void send({ type: 'status' })
    return () => {
      ticket.current++
    }
  }, [])
  useEffect(() => {
    if (!room) return
    const timer = setInterval(() => {
      if (!document.hidden) void send({ type: 'status' })
    }, 2000)
    return () => clearInterval(timer)
  }, [!!room])
  const origin = site ?? control?.origin ?? ''
  const local = /^http:\/\/(127\.0\.0\.1|localhost|\[::1\])(:|$)/i
  return (
    <div className="rt-live-sharing">
      {message && <strong role="alert">{message}</strong>}
      {!control && (
        <button type="button" onClick={() => void send({ type: 'status' })}>
          {t(message ? 'liveRetry' : 'loading')}
        </button>
      )}
      {control?.error && (
        <button type="button" onClick={() => void send({ type: 'status' })}>
          {t('liveRetry')}
        </button>
      )}
      {control && !control.error && !room && (
        <>
          <small>{t('liveStatus')}</small>
          <label>
            {t('liveSite')}
            <input
              type="url"
              value={origin}
              maxLength={300}
              onChange={(e) => edit(e.target.value)}
              spellCheck={false}
            />
          </label>
          <small>{t('liveSiteHint')}</small>
          <label>
            <input type="checkbox" checked={names} onChange={(e) => allow(e.target.checked)} />{' '}
            {t('liveNames')}
          </label>
          <label>
            <input type="checkbox" checked={excerpts} onChange={(e) => permit(e.target.checked)} />{' '}
            {t('liveExcerpts')}
          </label>
          <button
            type="button"
            className="rt-live-primary"
            disabled={busy || !origin.trim()}
            onClick={() => void send({ type: 'start', origin: origin.trim(), names, excerpts })}
          >
            {t('liveStart')}
          </button>
        </>
      )}
      {room && (
        <>
          <div className="rt-live-line">
            <b>
              {t('liveExpires')} {new Date(room.expires).toLocaleTimeString()}
            </b>
            <button
              type="button"
              disabled={busy}
              className="rt-live-stop"
              onClick={() => void send({ type: 'stop' })}
            >
              {t('liveStop')}
            </button>
          </div>
          {local.test(control.origin) && <strong>{t('liveLocal')}</strong>}
          {room.devices.map((d) => (
            <div className="rt-live-line" key={d.id}>
              <div>
                <b>{d.code}</b> <small>{t(d.approved ? 'liveAllowed' : 'livePending')}</small>
              </div>
              {!d.approved && (
                <button
                  type="button"
                  className="rt-live-primary"
                  disabled={busy}
                  onClick={() => void send({ type: 'approve', device: d.id })}
                >
                  {t('liveApprove')}
                </button>
              )}
              <button
                type="button"
                disabled={busy}
                onClick={() => void send({ type: 'remove', device: d.id })}
              >
                {t(d.approved ? 'liveRemove' : 'liveReject')}
              </button>
            </div>
          ))}
          {room.excerpts && <small>{t('liveRead')}</small>}
          {entry?.text &&
            (sent ? (
              <button type="button" onClick={done}>
                {t('liveSharedOk')}
              </button>
            ) : room.excerpts && room.devices.some((d) => d.approved) ? (
              <>
                <small>{t('liveConfirm')}</small>
                <blockquote>{entry.text}</blockquote>
                <button
                  type="button"
                  disabled={busy}
                  className="rt-live-primary"
                  onClick={() => void send({ type: 'share', seatId: entry.from, text: entry.text! })}
                >
                  {t('liveShare')}
                </button>
              </>
            ) : (
              <small>
                {t('liveExcerpts')} · {t('liveExpired')}
              </small>
            ))}
          {room.url && <Invite url={room.url} t={t} key={room.url} />}
          <button type="button" disabled={busy} onClick={() => void send({ type: 'invite' })}>
            {t('liveInvite')}
          </button>
        </>
      )}
    </div>
  )
}
