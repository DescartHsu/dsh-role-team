import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { OfficeTimeline, type Handoff } from '../../../shared/office-timeline.js'
import type { LiveNote, OfficeReport } from '../../../shared/office-live.js'
import type { Ui } from '../../ui.js'
import type { Member } from './OfficeView.js'
import { Sharing, type Manage } from './Sharing.js'

type T = Ui['t']
export type LiveOptions = {
  handoffs?: Handoff[]
  manage?: Manage
  reports?: () => Promise<OfficeReport[]>
  observer?: { notes: LiveNote[]; now: number; offline: boolean }
}
function words(n: LiveNote, t: T) {
  if (n.text) return n.text
  const kind = n.kind
  return t(
    kind === 'delivered'
      ? 'liveDelivered'
      : kind === 'report'
        ? 'liveReported'
        : kind === 'handoff'
          ? 'liveSent'
          : kind === 'ended'
            ? 'liveEnded'
            : kind === 'excerpt'
              ? 'liveShared'
              : kind === 'archived'
                ? 'archive'
                : kind,
  )
}
function category(n: LiveNote, t: T) {
  return t(
    n.kind === 'delivered'
      ? 'liveDelivered'
      : n.kind === 'excerpt'
        ? 'liveShared'
        : n.text
          ? 'liveSummary'
          : 'liveActivity',
  )
}
function choose(notes: LiveNote[]) {
  const recent = notes.filter((n) => n.at === notes[0]?.at)
  return (
    recent.find((n) => n.kind === 'seatApproval') ??
    recent.find((n) => n.text) ??
    recent.find((n) => n.to) ??
    recent[0]
  )
}
export function useLive(
  t: T,
  members: Member[],
  selected: string,
  select: (id: string) => void,
  options: LiveOptions,
  paused: boolean,
  editing: boolean,
) {
  const { observer, manage, handoffs } = options
  const timeline = useRef(new OfficeTimeline())
  const [local, setLocal] = useState<LiveNote[]>([])
  const [open, show] = useState<'feed' | 'share' | undefined>(observer ? 'feed' : undefined)
  const [review, inspect] = useState<LiveNote>()
  const [tab, filter] = useState<'all' | 'talk' | 'one'>('all')
  const [bubbles, toggle] = useState(true),
    [voice, sound] = useState(false),
    [follow, track] = useState(!!observer)
  const [problem, warn] = useState(false)
  const [current, display] = useState<LiveNote>()
  const stateKey = JSON.stringify([members.map((m) => [m.id, m.state]), handoffs])
  useEffect(() => {
    if (observer) return
    const update = () => setLocal(timeline.current.update(members, handoffs ?? [], Date.now()))
    update()
    const timer = setInterval(update, 10000)
    return () => clearInterval(timer)
  }, [stateKey, !!observer])
  useEffect(() => {
    if (!options.reports || observer) return
    const read = options.reports
    let disposed = false,
      timer: ReturnType<typeof setTimeout>
    const seen = new Set<string>()
    async function update() {
      try {
        if (document.hidden) return
        const page = await read()
        if (disposed || !page?.length) return
        for (const report of page) {
          if (seen.has(report.key)) continue
          seen.add(report.key)
          if (seen.size > 100) seen.delete(seen.keys().next().value!)
          const { from, to, text } = report
          timeline.current.append({ kind: 'delivered', from, to, text, at: Date.now() })
          setLocal(timeline.current.notes)
        }
      } catch {
        /* State bubbles remain available on hosts without the optional report feed. */
      } finally {
        if (!disposed) timer = setTimeout(update, 2200)
      }
    }
    void update()
    return () => {
      disposed = true
      clearTimeout(timer)
    }
  }, [!!options.reports, !!observer])
  const notes = observer?.notes ?? local
  const name = (id: string) => members.find((m) => m.id === id)?.name ?? ''
  const latest = notes[0]?.seq
  const previous = useRef<number>()
  const wasSuspended = useRef(false)
  const synth = typeof window === 'undefined' ? undefined : window.speechSynthesis
  const utterance = useRef<SpeechSynthesisUtterance>()
  function silence() {
    if (utterance.current) {
      synth?.cancel()
      utterance.current = undefined
    }
  }
  function voices() {
    const zh = t('liveFeed').includes('动态')
    return synth?.getVoices().filter((v) => v.localService && (zh ? /^zh/i : /^en/i).test(v.lang)) ?? []
  }
  function speak(note: LiveNote) {
    const list = voices()
    if (!synth || !list.length) {
      warn(true)
      sound(false)
      return
    }
    silence()
    const line = new SpeechSynthesisUtterance(name(note.from) + '。' + words(note, t))
    line.voice =
      list[
        Math.max(
          0,
          members.findIndex((m) => m.id === note.from),
        ) % list.length
      ]
    line.lang = line.voice.lang
    line.onerror = (ev) => {
      if (utterance.current === line && !['interrupted', 'canceled'].includes(ev.error)) {
        warn(true)
        sound(false)
      }
    }
    line.onend = () => {
      if (utterance.current === line) utterance.current = undefined
    }
    utterance.current = line
    synth.speak(line)
  }
  const suspended = !!observer?.offline || paused || editing
  useEffect(() => {
    const prior = previous.current
    const resumed = wasSuspended.current
    wasSuspended.current = suspended
    previous.current = latest
    const n = choose(notes)
    if (suspended || !n || document.hidden || resumed) {
      silence()
      display(undefined)
      return
    }
    if (latest === prior) return
    const age = (observer?.now ?? Date.now()) - n.at
    if (age > 5600) return
    display(n)
    if (follow && n.from !== selected) select(n.from)
    if (voice && !resumed && prior != null && n.seq > prior && (tab !== 'one' || selected === n.from))
      speak(n)
    const timer = setTimeout(() => display(undefined), Math.max(100, 5600 - age))
    return () => clearTimeout(timer)
  }, [latest, suspended])
  useEffect(() => {
    const hidden = () => {
      if (document.hidden) {
        silence()
        display(undefined)
      }
    }
    document.addEventListener('visibilitychange', hidden)
    return () => {
      silence()
      document.removeEventListener('visibilitychange', hidden)
    }
  }, [])
  function pin(id: string) {
    track(false)
    select(id)
  }
  function panel(kind: 'feed' | 'share') {
    inspect(undefined)
    show(open === kind ? undefined : kind)
  }
  const visible = notes.filter(
    (n) => name(n.from) && (tab === 'all' || (tab === 'talk' ? n.to || n.text : n.from === selected)),
  )
  const bubble =
    bubbles && !suspended && current && name(current.from) && (tab !== 'one' || current.from === selected)
      ? current
      : undefined
  const drawer = open && !editing && (
    <aside className="rt-live-feed" aria-label={t(open === 'feed' ? 'liveFeed' : 'liveObserve')}>
      <div className="rt-live-line rt-live-title">
        <b>{t(open === 'feed' ? 'liveFeed' : 'liveObserve')}</b>
        <button type="button" aria-label={t('liveHide')} onClick={() => show(undefined)}>
          ×
        </button>
      </div>
      {open === 'share' && manage ? (
        <Sharing t={t} manage={manage} entry={review} done={() => panel('feed')} />
      ) : (
        <>
          <div className="rt-live-line rt-live-options">
            <button type="button" aria-pressed={bubbles} onClick={() => toggle(!bubbles)}>
              {t('liveBubbles')}
            </button>
            <button
              type="button"
              aria-pressed={follow}
              onClick={() => {
                track(!follow)
                if (!follow) {
                  filter('all')
                  if (current) select(current.from)
                }
              }}
            >
              {t('liveFollow')}
            </button>
            <button
              type="button"
              aria-pressed={voice}
              onClick={() => {
                if (voice) {
                  silence()
                  sound(false)
                  return
                }
                const ok = !!voices().length
                warn(!ok)
                sound(ok)
              }}
            >
              {t('liveVoice')}
            </button>
          </div>
          {problem && <small role="status">{t('liveNoVoice')}</small>}
          <div className="rt-live-line rt-live-tabs">
            <button type="button" aria-pressed={tab === 'all'} onClick={() => filter('all')}>
              {t('liveAll')}
            </button>
            <button type="button" aria-pressed={tab === 'talk'} onClick={() => filter('talk')}>
              {t('liveTalk')}
            </button>
            <button
              type="button"
              aria-pressed={tab === 'one'}
              onClick={() => {
                track(false)
                filter('one')
              }}
            >
              {name(selected) || t('liveTrack')}
            </button>
          </div>
          <div className="rt-live-list">
            {!visible.length && <small>{t('liveQuiet')}</small>}
            {visible.map((n) => (
              <div key={n.seq} className="rt-live-row" data-alert={n.kind === 'seatApproval' || undefined}>
                <button type="button" onClick={() => pin(n.from)}>
                  <div>
                    <b>
                      {name(n.from)}
                      {n.to ? ' → ' + name(n.to) : ''}
                    </b>
                    <time>{new Date(n.at).toLocaleTimeString()}</time>
                  </div>
                  <p>{words(n, t)}</p>
                  <small>{category(n, t)}</small>
                </button>
                {manage && n.text && (
                  <button
                    type="button"
                    onClick={() => {
                      inspect(n)
                      show('share')
                    }}
                  >
                    {t('liveShare')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </aside>
  )
  return { drawer, open, panel, pin, bubble, follow }
}

// Reuse the projected head position. Keep all bubble motion outside React's render loop.
export function Speech({
  note,
  labels,
  name,
  t,
  close,
  three,
}: {
  note: LiveNote
  labels: React.RefObject<HTMLDivElement>
  name: string
  t: T
  close: boolean
  three: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = ref.current!,
      root = el.parentElement!
    const anchor = Array.from(labels.current?.children ?? []).find(
      (n) => (n as HTMLElement).dataset.seatId === note.from,
    ) as HTMLElement | undefined
    if (!anchor) {
      el.hidden = true
      return
    }
    let frame = 0
    const paint = () => {
      frame = requestAnimationFrame(paint)
      el.hidden = anchor.hidden
      if (anchor.hidden) return
      const w = root.clientWidth,
        h = root.clientHeight
      const aw = el.offsetWidth / 2
      const x = three && anchor.dataset.headX ? Number(anchor.dataset.headX) : anchor.offsetLeft
      const y =
        three && anchor.dataset.headY ? Number(anchor.dataset.headY) : anchor.offsetTop - anchor.offsetHeight
      const cx = Math.max(aw + 6, Math.min(w - aw - 6, x))
      const top = y - el.offsetHeight - 11
      const bounds = Array.from(labels.current?.children ?? []) as HTMLElement[]
      const blocked = bounds.some(
        (b) =>
          b !== anchor &&
          !b.hidden &&
          Math.abs(b.offsetLeft - cx) < aw + 10 &&
          b.offsetTop - b.offsetHeight * 0.65 > top - 10 &&
          b.offsetTop - b.offsetHeight * 0.65 < y + 5,
      )
      const dock = close || top < 5 || blocked || (three && w > 530 && top < 55 && cx - aw < 205)
      el.dataset.dock = String(dock)
      el.style.left = (dock ? w / 2 : cx) + 'px'
      el.style.top = (dock ? Math.max(4, h - el.offsetHeight - (close ? 55 : 10)) : top) + 'px'
      el.style.setProperty('--tip', Math.min(aw - 14, Math.max(14 - aw, x - cx)) + 'px')
    }
    paint()
    return () => cancelAnimationFrame(frame)
  }, [note.seq, labels, close, three])
  return (
    <div
      ref={ref}
      role="status"
      className="rt-live-bubble"
      data-alert={note.kind === 'seatApproval' || undefined}
    >
      <div>
        <b>{name}</b>
        <small>{category(note, t)}</small>
      </div>
      <p>{words(note, t)}</p>
    </div>
  )
}
