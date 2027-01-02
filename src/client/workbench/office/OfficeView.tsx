import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { defaultOffice, type Costume, type OfficeFigure } from '../../../shared/index.js'
import { Design, edit, useSheets, type Customize, type Draft } from './Design.js'
import type { Zone } from './rooms.js'
import type { Ui } from '../../ui.js'
import { capacity, plan, renderer, type Link, type Plan, type View } from './scene.js'
import { styleSeed, type OfficeState } from './sprites.js'
import type { AssetIssue, MeshFile } from './assets.js'
import { usePlacement, type Picker } from './placement.js'
import { useLive, Speech, type LiveOptions } from './Live.js'
import { canPlace } from './commute.js'

export type Member = {
  id: string
  name: string
  state: OfficeState
  lead: boolean
  detail?: string
  roleId?: string | null
  mesh?: MeshFile
  meshIssue?: AssetIssue
  hasMesh?: boolean
  art?: Costume
  artIssue?: AssetIssue
  figure?: OfficeFigure
  custom?: boolean
}
type Props = Customize & LiveOptions & {
  retryAssets(): void
  retrying: boolean
  members: Member[]
  links: Link[]
  selected: string
  onSelect(id: string): void
  onChat(id: string): void
  onTasks(): void
  portrait?: ReactNode
  t: Ui['t']
}
const shapes = {
  waves: 'M2 12h5l4-8 4 16 3-8h4',
  screen: 'M3 4h18v13H3zM12 17v4M7 21h10M7 9q5-4 10 0M10 12q2-2 4 0',
  focus:
    'M3 10V5a2 2 0 0 1 2-2h5m4 0h5a2 2 0 0 1 2 2v5m0 4v5a2 2 0 0 1-2 2h-5m-4 0H5a2 2 0 0 1-2-2v-5M8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0',
  paint: 'M3 3h18v7H3zM18 10v4h-6v3M10 17h4v5h-4z',
  office: 'M3 21h18M5 21V4h10v17m0-12h5v12M8 8h1m3 0h.1M8 12h1m3 0h.1m-3 9v-5h3v5',
  people:
    'M15 21v-2a5 5 0 00-5-5H7a5 5 0 00-5 5v2M12 7a3.5 3.5 0 11-7 0 3.5 3.5 0 017 0ZM16 4a3.5 3.5 0 010 7m1 3c4 1 5 3 5 7',
  sun: 'M17 12a5 5 0 11-10 0 5 5 0 0110 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
  moon: 'M21 14A9.5 9.5 0 0110 3a9.5 9.5 0 1011 11Z',
  pause: 'M6 4h4v16H6zM14 4h4v16h-4z',
  play: 'M7 4v16l13-8z',
  chat: 'M4 4h16a1 1 0 011 1v11a1 1 0 01-1 1h-9l-6 4v-4H4a1 1 0 01-1-1V5a1 1 0 011-1M7 9h10M7 13h6',
  board: 'M8 4H4v17h16V4h-4M8 3h8v4H8zM8 12h8m-8 4h6',
  prev: 'M15 6l-6 6 6 6',
  next: 'M9 6l6 6-6 6',
  expand: 'M9 3H3v6m12-6h6v6m0 6v6h-6M3 15v6h6',
  shrink: 'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
}
export function Glyph({ name }: { name: keyof typeof shapes }) {
  return (
    <svg
      width="16"
      height="16"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={shapes[name]} />
    </svg>
  )
}

function Scene({
  grid,
  view,
  paused,
  labels,
  picker,
}: {
  grid: Plan
  view: View
  paused: boolean
  labels: React.RefObject<HTMLDivElement>
  picker: React.MutableRefObject<Picker | undefined>
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const elapsed = useRef(0)
  const current = useRef(view)
  const paint = useRef<ReturnType<typeof renderer>>()
  useLayoutEffect(() => {
    const projection: Picker = { drop: (x, y, id) => grid.drop(x, y, id, current.current.actors) }
    picker.current = projection
    if (canvas.current?.ownerDocument.defaultView?.CanvasRenderingContext2D)
      paint.current = renderer(canvas.current, grid, view.night, view.room, labels)
    return () => {
      if (picker.current === projection) picker.current = undefined
      paint.current = undefined
    }
  }, [grid, view.night, view.room])
  useLayoutEffect(() => {
    current.current = view
    paint.current?.(view, elapsed.current, paused)
  }, [view, grid, paused])
  useEffect(() => {
    if (paused || !paint.current) return
    let last = performance.now()
    let frame: number | undefined
    const draw = (now: number) => {
      if (now - last >= 76) {
        elapsed.current += Math.min(0.18, (now - last) / 1000)
        last = now
        paint.current?.(current.current, elapsed.current, false)
      }
      frame = requestAnimationFrame(draw)
    }
    const changed = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      last = performance.now()
      if (!document.hidden) frame = requestAnimationFrame(draw)
    }
    changed()
    document.addEventListener('visibilitychange', changed)
    return () => {
      document.removeEventListener('visibilitychange', changed)
      if (frame !== undefined) cancelAnimationFrame(frame)
    }
  }, [paused])
  return <canvas aria-hidden="true" ref={canvas} />
}

const working = (m: Member) =>
  m.state === 'seatWorking' || m.state === 'seatBackgroundJob' || m.state === 'seatDelegated'
const waiting = (m: Member) =>
  m.state === 'seatApproval' || m.state === 'seatUnread' || m.state === 'resetting'

export function OfficeView({
  members,
  selected,
  links,
  portrait,
  onSelect: selectMember,
  observer, manage, handoffs, reports,
  onChat,
  onTasks,
  t,
  settings,
  save,
  retryAssets,
  retrying,
}: Props) {
  const [draft, setDraft] = useState<Draft>()
  const [locked, setLocked] = useState(false)
  const [fallback, setFallback] = useState(() => !window.WebGL2RenderingContext)
  const labels = useRef<HTMLDivElement>(null)
  const [modelFailures, setModelFailures] = useState<string[]>([])
  const [retryScene, setRetryScene] = useState(0)
  const [retrySheets, setRetrySheets] = useState(0)
  const [pan, setPan] = useState(false)
  const [zone, setZone] = useState<Zone>('overview')
  const [close, setClose] = useState(false)
  const [night, setNight] = useState(false)
  const [paused, setPaused] = useState(
    () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false,
  )
  const [expanded, setExpanded] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState([960, 560])
  const [width, height] = size
  const index = Math.max(
    0,
    members.findIndex((m) => m.id === selected),
  )
  const member = members[index]
  const floor = Math.floor(index / capacity)
  const total = Math.ceil(members.length / capacity)
  const visible = members.slice(floor * capacity, (floor + 1) * capacity)
  const editing = member && draft?.seatId === member.id ? draft : undefined
  const look = editing?.look || settings || defaultOffice
  // The DSH renderer loads one bundle. Defer Three.js initialization so
  // unsupported environments can still use chats and the pixel office.
  const [Diorama, setDiorama] = useState<typeof import('./Diorama.js').Diorama>()
  const wants3d = look.view === '3d' && !fallback
  useEffect(() => {
    if (!wants3d || Diorama) return
    let active = true
    void import('./Diorama.js').then(
      (module) => {
        if (active) setDiorama(() => module.Diorama)
      },
      () => {
        if (active) setFallback(true)
      },
    )
    return () => {
      active = false
    }
  }, [wants3d, Diorama])
  const three = wants3d && !!Diorama
  const { sheets, failed: sheetFailures } = useSheets(visible, editing, retrySheets)
  const warnings = new Map<string, Member[]>()
  const warn = (message: string, m: Member) => warnings.set(message, [...(warnings.get(message) ?? []), m])
  for (const m of visible) {
    const preview = editing?.seatId === m.id ? editing : undefined
    if (three) {
      if (preview?.mesh === undefined && m.meshIssue) {
        const issue = {
          missing: 'officeMeshMissing',
          read: 'officeMeshRead',
          invalid: 'officeMeshDamaged',
        } as const
        warn(t(issue[m.meshIssue]), m)
      } else if (modelFailures.includes(m.id)) warn(t('officeMeshError'), m)
    }
    if ((preview?.model === undefined && m.artIssue) || sheetFailures.includes(m.id))
      warn(t('officeLoading'), m)
  }
  const grid = useMemo(() => plan(width, height, visible.length), [width, height, visible.length])
  const scale = Math.min(width / grid.w, height / grid.h)
  const live = useLive(t,members,selected,selectMember,{observer,manage,handoffs,reports},paused,!!editing)
  const onSelect = live.pin
  const canMove = !observer && !editing && !(three && close)
  const placement = usePlacement(
    visible,
    JSON.stringify([three ? width / height < 1.12 : grid.w, three, visible.map((m) => m.id)]),
    canMove,
    selected,
    onSelect,
    !!observer,
  )
  const view: View = {
    room: look.room,
    night,
    selected: member?.id,
    links,
    actors: visible.map((m) => ({
      id: m.id,
      pin: placement.get(m.id),
      cast: look.cast,
      mesh: three
        ? editing?.seatId === m.id && editing.mesh !== undefined
          ? (editing.mesh ?? undefined)
          : m.mesh
        : undefined,
      sheet: three ? undefined : sheets.get(m.id),
      figure:
        editing?.seatId === m.id && editing.figure !== undefined ? (editing.figure ?? undefined) : m.figure,
      lead: m.lead,
      state: m.state,
      skin: styleSeed(m.id),
    })),
  }
  useLayoutEffect(() => {
    const el = viewport.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const resize = new ResizeObserver(([entry]) => {
      const { width: w, height: h } = entry.contentRect
      if (w && h) setSize([w, h])
    })
    resize.observe(el)
    return () => resize.disconnect()
  }, [])
  useEffect(() => {
    if (!expanded) return
    const close = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [expanded])
  const details = (m: Member) => t(m.state === 'archived' ? 'archive' : m.state)
  const cycle = (filter: (m: Member) => boolean) => {
    const next = [...members.slice(index + 1), ...members.slice(0, index + 1)].find(filter)
    if (next && !editing) onSelect(next.id)
  }
  const attention = members.filter(waiting).length
  const busy = members.filter(working).length
  const icon = (name: keyof typeof shapes, label: string, action: () => void) => (
    <button type="button" className="rt-bay-icon" title={label} aria-label={label} onClick={action}>
      <Glyph name={name} />
    </button>
  )
  return (
    <section
      className="rt-bay"
      aria-label={t('office')}
      data-expanded={expanded || undefined}
      data-night={night || undefined}
      data-viewer={observer ? true : undefined}
    >
      <header>
        <div className="rt-bay-count">
          <Glyph name="people" />
          {members.length}
          <span>{t('members')}</span>
          {members.length > 6 && !editing && (
            <>
              <Glyph name="next" />
              <select
                aria-label={t('officeLocate')}
                title={t('officeLocate')}
                value=""
                onChange={(e) => {
                  onSelect(e.target.value)
                  if (three) setClose(true)
                }}
              >
                <option disabled value="">
                  {t('officeLocate')}
                </option>
                {members.map((m, i) => (
                  <option value={m.id} key={m.id}>
                    {i + 1} · {m.name} · {details(m)}
                  </option>
                ))}
              </select>
            </>
          )}
        </div>
        <button
          type="button"
          disabled={!busy || !!editing}
          title={t('officeBusy')}
          aria-label={t('officeBusy') + ' ' + busy}
          onClick={() => cycle(working)}
        >
          <i />
          {busy} <span>{t('officeActive')}</span>
        </button>
        <button
          type="button"
          disabled={!attention || !!editing}
          title={t('officeAttention')}
          aria-label={t('officeAttention') + ' ' + attention}
          onClick={() => cycle(waiting)}
        >
          <i className="rt-bay-alert" />
          {attention} <span>{t('officePending')}</span>
        </button>
        <div className="rt-bay-tools">
          {!editing && <button type="button" aria-pressed={live.open==='feed'} title={t('liveFeed')} aria-label={t('liveFeed')} onClick={()=>live.panel('feed')}><Glyph name="waves"/><span>{t('liveFeed')}</span></button>}
          {!editing && manage && <button type="button" aria-pressed={live.open==='share'} title={t('liveObserve')} aria-label={t('liveObserve')} onClick={()=>live.panel('share')}><Glyph name="screen"/><span>{t('liveObserve')}</span></button>}
          {member && three && (
            <button
              type="button"
              aria-pressed={close}
              title={t(close ? 'officeOverview' : 'officeCloseUp')}
              aria-label={t(close ? 'officeOverview' : 'officeCloseUp')}
              onClick={() => setClose(!close)}
            >
              <Glyph name="focus" />
              <span>{t(close ? 'officeOverview' : 'officeCloseUp')}</span>
            </button>
          )}
          {member && save && (
            <button
              type="button"
              aria-pressed={!!editing}
              disabled={locked}
              title={t('officeDesign')}
              aria-label={t('officeDesign')}
              onClick={() => setDraft(editing ? undefined : edit(settings, member.id))}
            >
              <Glyph name="paint" />
              <span>{t('officeDesign')}</span>
            </button>
          )}
          {icon(night ? 'sun' : 'moon', t(night ? 'officeDay' : 'officeNight'), () => setNight(!night))}
          {icon(paused ? 'play' : 'pause', t(paused ? 'officePlay' : 'officePause'), () =>
            setPaused(!paused),
          )}
          {icon(expanded ? 'shrink' : 'expand', t(expanded ? 'officeShrink' : 'officeExpand'), () =>
            setExpanded(!expanded),
          )}
        </div>
      </header>
      {editing && save && (
        <Design
          t={t}
          member={member}
          renderFailed={three && modelFailures.includes(member.id)}
          draft={editing}
          update={setDraft}
          save={save}
          locked={locked}
          setLocked={setLocked}
          close={() => setDraft(undefined)}
        />
      )}
      {look.view === '3d' && fallback && <small role="status">{t('officeUnavailable')}</small>}
      {warnings.size > 0 && (
        <div className="rt-bay-warning" role="status">
          <div>
            {[...warnings].map(([message, affected]) => (
              <div key={message}>
                {affected.map((m) => (
                  <button
                    type="button"
                    disabled={!!editing}
                    key={m.id}
                    title={t('officeLocate')}
                    onClick={() => onSelect(m.id)}
                  >
                    {m.name}
                  </button>
                ))}
                {message}
              </div>
            ))}
          </div>
          <button
            type="button"
            disabled={retrying || locked}
            onClick={() => {
              if (three && modelFailures.length) setRetryScene((n) => n + 1)
              if (sheetFailures.length) setRetrySheets((n) => n + 1)
              retryAssets()
            }}
          >
            {t(retrying ? 'loading' : 'retry')}
          </button>
        </div>
      )}
      <div className="rt-live-body">
      <div className="rt-bay-view" ref={viewport} data-3d={three || undefined} data-room={look.room}>
        <div
          className="rt-bay-room"
          data-placing={placement.pending || undefined}
          {...placement.handlers}
          style={
            three
              ? { width, height }
              : { width: Math.floor(grid.w * scale), height: Math.floor(grid.h * scale) }
          }
        >
          {three ? (
            <Diorama
              key={retryScene}
              view={view}
              width={width}
              height={height}
              paused={paused || !!observer?.offline}
              close={close}
              labels={labels}
              picker={placement.picker}
              zone={zone}
              pan={pan}
              onError={() => setFallback(true)}
              onModelFailures={setModelFailures}
            />
          ) : (
            <Scene grid={grid} paused={paused || !!observer?.offline} view={view} labels={labels} picker={placement.picker} />
          )}
          <div className="rt-bay-labels" ref={labels}>
            {visible.map((m, i) => {
              const pos = grid.desks[i]
              const label = m.name + ' · ' + details(m)
              return (
                <button
                  type="button"
                  className="rt-bay-seat"
                  key={m.id}
                  data-seat-id={m.id}
                  data-movable={(canMove && canPlace(m.state)) || undefined}
                  data-placing={placement.pending === m.id || undefined}
                  data-pinned={!!placement.get(m.id) || undefined}
                  data-state={m.state}
                  aria-pressed={member.id === m.id}
                  aria-label={label}
                  title={[label, canMove && canPlace(m.state) && t('officeMove'), m.detail]
                    .filter(Boolean)
                    .join(' · ')}
                  disabled={!!editing && m.id !== member.id}
                  onClick={() => placement.choose(m.id)}
                  style={
                    three
                      ? undefined
                      : {
                          left: (100 * pos.x) / grid.w + '%',
                          top: (100 * (pos.y + 25)) / grid.h + '%',
                          width: 13900 / grid.w + '%',
                          height: 9200 / grid.h + '%',
                        }
                  }
                >
                  <span>
                    <i />
                    <strong>{m.name}</strong>
                  </span>
                </button>
              )
            })}
          </div>
          {live.bubble && <Speech key={live.bubble.seq} note={live.bubble} labels={labels}
            name={members.find(m=>m.id===live.bubble?.from)?.name??''} t={t} close={three&&close} three={three}/>}
          <div ref={placement.marker} hidden className="rt-bay-drop" aria-hidden="true">
            <span>{t('officeNoDrop')}</span>
          </div>
          {three && !close && (
            <div className="rt-bay-nav">
              <select
                aria-label={t('officeZone')}
                value={zone}
                className="rt-bay-zone"
                onChange={(e) => setZone(e.target.value as Zone)}
              >
                <option value="overview">{t('officeFloor')}</option>
                <option value="desks">{t('officeDesks')}</option>
                <option value="cafe">{t('officeCafe')}</option>
                <option value="meeting">{t('officeMeeting')}</option>
                <option value="terrace">{t('officeTerrace')}</option>
                <option value="library">{t('officeLibrary')}</option>
                <option value="garden">{t('officeGarden')}</option>
                <option value="forum">{t('officeForum')}</option>
              </select>
              <button type="button" aria-pressed={pan} onClick={() => setPan(!pan)}>
                {t('officePan')}
              </button>
            </div>
          )}
          {placement.pending && (
            <div className="rt-bay-destination">
              <span role="status">
                <strong>{member?.name}</strong>
                {t('officeDestination')}
              </span>
              <button type="button" onClick={placement.cancel}>
                {t('cancel')} <kbd>Esc</kbd>
              </button>
            </div>
          )}
        </div>
      </div>
      {live.drawer}
      </div>
      {observer && <div className="rt-view-roster">{members.map(m=><button key={m.id} aria-pressed={m.id===member?.id} type="button" onClick={()=>onSelect(m.id)}>{m.name}<small>{details(m)}</small></button>)}</div>}
      {member && !editing && (
        <footer>
          {three && member.art && sheets.has(member.id) ? (
            <span className="rt-avatar rt-studio-portrait">
              <canvas
                ref={(canvas) => {
                  const sheet = sheets.get(member.id)
                  if (!sheet || !canvas) return
                  const edge = member.art!.frames === 1 ? 160 : member.art!.frames <= 4 ? 80 : 40
                  canvas.getContext('2d')?.drawImage(sheet.source, 0, 0, edge, edge, 0, 0, 80, 80)
                }}
                width="80"
                height="80"
              />
            </span>
          ) : (
            portrait
          )}
          <div className="rt-bay-info" aria-live="polite">
            <div>
              <strong title={member.name}>{member.name}</strong>
              <span data-state={member.state}>
                <i />
                {details(member)}
              </span>
            </div>
            <small title={member.detail}>
              {member.detail || (member.lead ? t('leader') : t('officeMember'))}
            </small>
          </div>
          {placement.get(member.id) && (
            <button className="rt-bay-release" type="button" onClick={() => placement.reset(member.id)}>
              {t('officeRelease')}
            </button>
          )}
          {three && close && members.length > 1 ? (
            <div className="rt-bay-pages">
              {icon('prev', t('officePrevMember'), () =>
                onSelect(members[(index + members.length - 1) % members.length].id),
              )}
              <span>
                {index + 1} / {members.length}
              </span>
              {icon('next', t('officeNextMember'), () => onSelect(members[(index + 1) % members.length].id))}
            </div>
          ) : (
            total > 1 && (
              <div className="rt-bay-pages">
                {icon('prev', t('officePrev'), () =>
                  onSelect(members[((floor + total - 1) % total) * capacity].id),
                )}
                <span>
                  {floor + 1} / {total}
                </span>
                {icon('next', t('officeNext'), () => onSelect(members[((floor + 1) % total) * capacity].id))}
              </div>
            )
          )}
          {observer ? <small className="rt-live-readonly">{t('liveView')}</small> : <>{icon('board', t('teamPanel'), () => {
            setExpanded(false)
            onTasks()
          })}
          <button
            type="button"
            className="rt-bay-open"
            title={t('officeChat')}
            aria-label={t('officeChat')}
            onClick={() => onChat(member.id)}
          >
            <Glyph name="chat" />
            <span>{t('officeChat')}</span>
          </button></>}
        </footer>
      )}
    </section>
  )
}
