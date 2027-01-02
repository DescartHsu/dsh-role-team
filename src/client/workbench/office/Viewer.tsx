import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { officePath, type OfficeSnapshot } from '../../../shared/office-live.js'
import type { Ui } from '../../ui.js'
import en from '../../../../locales/en-US.json' with { type: 'json' }
import zh from '../../../../locales/zh-CN.json' with { type: 'json' }
import { OfficeView } from './OfficeView.js'
import css from './office.css'

const chinese = navigator.language.toLowerCase().startsWith('zh')
document.documentElement.lang = chinese ? 'zh-CN' : 'en'
const t: Ui['t'] = (key) => (chinese ? zh.ui : en.ui)[key]
const theme = document.createElement('style')
theme.textContent =
  css +
  `
*{box-sizing:border-box}
body{margin:0;background:#101b2a;color:#e5ecf8;font:14px/1.5 system-ui,sans-serif}
#root{display:flex;height:100vh;height:100dvh;flex-direction:column;padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
#connect{margin:auto;display:grid;gap:12px;width:min(88%,390px);padding:30px;text-align:center;background:#1b2c42;border:1px solid #344962;border-radius:22px}
#connect b{color:#7de9ca;letter-spacing:.22em;font-size:32px}
#connect small,#banner small{color:#b2c8d8}
#banner{padding:8px 14px;display:flex;align-items:center;gap:8px;background:#101a2a;flex-wrap:wrap}
#banner b{color:#7de9ca;margin-right:auto}
#banner small{font-size:12px}
#block{position:fixed;inset:0;display:grid;place-content:center;text-align:center;background:#101c30e8;z-index:999;gap:12px}
.rt-view-roster{display:flex;gap:6px;padding:6px 9px;background:#152236;overflow-x:auto;flex:none}
.rt-view-roster button{padding:6px 12px;font:inherit;color:#d8e8fb;display:flex;flex-direction:column;gap:2px;white-space:nowrap;background:#213149;border:1px solid #2b3f54;cursor:pointer;border-radius:8px}
.rt-view-roster button[aria-pressed=true]{border-color:#86ead9;background:#184a46}
.rt-view-roster small{display:block;color:#a7cad9}
@media(max-width:680px){#banner{padding:6px 10px}#banner small:last-child{display:none}.rt-view-roster button{font-size:12px}}
`
document.head.append(theme)
const invitation = location.hash.slice(1)
history.replaceState(null, '', officePath)
const storageKey = 'role-team.office.view'
function remember(secret: string) {
  try {
    if (secret) sessionStorage.setItem(storageKey, secret)
    else sessionStorage.removeItem(storageKey)
  } catch {
    /* memory only */
  }
}
function recall() {
  try {
    return sessionStorage.getItem(storageKey) ?? ''
  } catch {
    return ''
  }
}
const noop = () => {}
function Viewer() {
  const [value, set] = useState<OfficeSnapshot>()
  const [code, wait] = useState('')
  const [expired, end] = useState(false)
  const [offline, disconnect] = useState(false)
  const [selected, choose] = useState('')
  useEffect(() => {
    let pair = invitation,
      secret = pair ? '' : recall(),
      stopped = false,
      timer: ReturnType<typeof setTimeout> | undefined
    let inflight: AbortController | undefined
    if (pair) remember('')
    function revoked() {
      remember('')
      set(undefined)
      wait('')
      end(true)
      stopped = true
    }
    const poll = async () => {
      if (stopped || inflight) return
      if (!pair && !secret) return revoked()
      const abort = new AbortController()
      inflight = abort
      const timeout = setTimeout(() => abort.abort(), 7500)
      try {
        const response = await fetch(officePath + (pair ? '/pair' : '/state'), {
          method: 'POST',
          credentials: 'omit',
          cache: 'no-store',
          redirect: 'error',
          mode: 'same-origin',
          headers: { 'X-Office-Session': pair || secret },
          signal: abort.signal,
        })
        if (stopped) return
        if ([401, 403, 404, 405, 410].includes(response.status)) return revoked()
        if (!response.ok) throw Error()
        if (!response.headers.get('content-type')?.includes('application/json')) return revoked()
        const data = await response.json()
        if (stopped) return
        if (pair) {
          secret = data.secret
          remember(secret)
          pair = ''
        }
        if (data.code) {
          wait(data.code)
        } else {
          wait('')
          set(data)
          choose((prev) =>
            data.members.some((m: { id: string }) => m.id === prev) ? prev : data.members[0].id,
          )
        }
        disconnect(false)
      } catch {
        if (!stopped) disconnect(true)
      } finally {
        clearTimeout(timeout)
        inflight = undefined
        if (!stopped) timer = setTimeout(poll, document.hidden ? 8000 : 1700)
      }
    }
    const resume = () => {
      if (document.hidden) {
        disconnect(true)
        return
      }
      clearTimeout(timer)
      void poll()
    }
    void poll()
    document.addEventListener('visibilitychange', resume)
    return () => {
      stopped = true
      inflight?.abort()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [])
  if (!value)
    return (
      <section id="connect">
        <strong>Office Live · {t('liveView')}</strong>
        {code && <b>{code}</b>}
        <span>{t(expired ? 'liveNew' : offline ? 'liveLost' : code ? 'liveWaiting' : 'loading')}</span>
        <small>{t('liveMore')}</small>
      </section>
    )
  return (
    <>
      <div id="banner">
        <b>Office Live · {t('liveView')}</b>
        <small>
          {t('liveReconnect')} {new Date(value.now).toLocaleTimeString()}
        </small>
        <small>{t('liveModel')}</small>
      </div>
      <OfficeView
        key={value.epoch}
        t={t}
        members={value.members}
        observer={{ notes: value.notes, now: value.now, offline }}
        selected={selected}
        links={value.links}
        settings={value.look}
        retryAssets={noop}
        retrying={false}
        onSelect={choose}
        onChat={noop}
        onTasks={noop}
      />
      {offline && (
        <div id="block" role="status">
          {t('liveLost')}
          <small>
            {t('liveReconnect')} {new Date(value.now).toLocaleTimeString()}
          </small>
        </div>
      )}
    </>
  )
}
createRoot(document.getElementById('root')!).render(<Viewer />)
