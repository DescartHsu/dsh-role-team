import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { RoleAvatar } from '../../roles/RoleAvatar.js'
import { useUi } from '../../ui.js'
import { useTeamActivity, type TeamViewProps } from '../team-activity.js'
import { ancestors, arrange, reporting, route, structure, width, height } from './layout.js'
import { useCamera } from './camera.js'

const paths = {
  tree: 'M9 3h6v5H9zM12 8v5M5 16v-3h14v3M2 16h6v5H2zM16 16h6v5h-6z',
  search: 'M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
  fit: 'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5M8 8h8v8H8z',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  expand: 'M4 10V4h6M4 4l6 6m4 4 6 6m-6 0h6v-6M4 15v5h5m6-16h5v5',
  restore: 'M4 4l6 6m0-6v6H4m16 10-6-6m0 6v-6h6',
  locate: 'M4 12a8 8 0 1 1 16 0 8 8 0 1 1-16 0M12 2v4m0 12v4M2 12h4m12 0h4M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
  next: 'M6 12h12m-5-5 5 5-5 5',
  chat: 'M4 4h16v13H9l-5 4zM8 9h8m-8 4h5',
  tasks: 'M9 5H5v16h14V5h-4M9 3h6v4H9zM9 11h6m-6 5h6',
  crown: 'M3 6l5 4 4-6 4 6 5-4-2 11H5zM6 20h12',
  layer: 'M4 7h14m-4-4 4 4-4 4M20 17H6m4-4-4 4 4 4',
  unfold: 'M4 4h16M4 20h16M12 8v8M8 12h8',
}
export function TopologyIcon({ name = 'tree' }: { name?: keyof typeof paths }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  )
}

export function TeamTopology(props: TeamViewProps) {
  const { team, seats, tasks, target, onSelect, onChat, onTasks } = props
  const { t } = useUi()
  const { members, delegations } = useTeamActivity(props)
  const [folded, setFolded] = useState(() => new Set<string>())
  const [expanded, setExpanded] = useState(false)
  const [show, setShow] = useState(true)
  const [query, setQuery] = useState('')
  const root = useRef<HTMLElement>(null)
  const [narrow, setNarrow] = useState(false)
  const marker = useId().replace(/:/g, '')
  const chosen = members.find((m) => m.id === target) ?? members[0]
  const active = chosen?.id ?? ''
  const signature = JSON.stringify([team.run.leaderSeatId, seats.map((s) => [s.seatId, s.parentSeatId])])
  const tree = useMemo(() => structure(seats, team.run.leaderSeatId), [signature])
  const trail = useMemo(() => ancestors(tree, active), [tree, active])
  const plan = useMemo(() => arrange(tree, folded, narrow), [tree, folded, narrow])
  const camera = useCamera(plan, active)
  const names = new Map(members.map((m) => [m.id, m.name]))
  const keyword = query.trim().toLocaleLowerCase()
  const results = keyword ? members.filter((m) => m.name.toLocaleLowerCase().includes(keyword)) : []
  const matches = new Set(results.map((m) => m.id))
  const marked = results.findIndex((m) => m.id === active)
  const links = delegations.filter(
    (d) => d.fromSeatId !== d.toSeatId && names.has(d.fromSeatId) && names.has(d.toSeatId),
  )
  const edges = new Map<string, (typeof links)[number]>()
  for (const link of links) {
    const key = JSON.stringify([link.fromSeatId, link.toSeatId])
    const current = edges.get(key)
    if (!current || link.waitingUser || current.settledBuffered) edges.set(key, link)
  }
  const connected = links.filter((d) => d.fromSeatId === active || d.toSeatId === active)
  const [detail, setDetail] = useState('')
  const selectedLink = connected.find((d) => d.delegationId === detail) ?? connected[0]
  const destination = useRef<string>()
  useLayoutEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const obs = new ResizeObserver(([e]) => setNarrow(e.contentRect.width < 550))
    obs.observe(el)
    return () => obs.disconnect()
  }, [])
  // Reveal selections from search, the member strip or the tree editor.
  useLayoutEffect(() => {
    if (!plan.positions.has(active) && tree.nodes.has(active)) {
      setFolded((prev) => new Set([...prev].filter((k) => !trail.has(k))))
      return
    }
    const pos = plan.positions.get(active)
    if (pos && destination.current === active) {
      destination.current = undefined
      camera.locate(pos)
    }
  }, [active, plan, trail])
  useEffect(() => {
    if (!expanded) return
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setExpanded(false)
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [expanded])
  function visit(id: string) {
    const pos = plan.positions.get(id)
    if (pos && active === id) camera.locate(pos)
    else destination.current = id
    onSelect(id)
  }
  function toggle(id: string) {
    const next = new Set(folded)
    if (!next.delete(id)) {
      next.add(id)
      if (trail.has(id)) onSelect(id)
    }
    setFolded(next)
  }
  function findNext() {
    if (results.length) visit(results[(marked + 1) % results.length].id)
  }
  const control = (name: keyof typeof paths, label: string, action: () => void, disable = false) => (
    <button type="button" aria-label={label} title={label} disabled={disable} onClick={action}>
      <TopologyIcon name={name} />
    </button>
  )
  const label = (m: (typeof members)[number]) => t(m.state === 'archived' ? 'archive' : m.state)
  const parent = tree.nodes.get(active)?.parent
  const focus = plan.positions.get(active)
  const currentTask = selectedLink?.summary || chosen?.task
  const linkStatus =
    selectedLink &&
    (selectedLink.waitingUser || tasks.pendingApprovalSeatIds.includes(selectedLink.toSeatId)
      ? t('seatApproval')
      : selectedLink.settledBuffered
        ? t('liveTreeStatusBuffered')
        : t('topoDelegation'))
  return (
    <section className="rt-map" ref={root} data-expanded={expanded || undefined} aria-label={t('topoTitle')}>
      <div className="rt-map-bar">
        <span className="rt-map-count">
          <TopologyIcon />
          <strong>{members.length}</strong>
          <span>{t('members')}</span>
        </span>
        <button
          className="rt-map-layer"
          type="button"
          aria-pressed={show}
          title={t('topoShow')}
          aria-label={t('topoShow')}
          onClick={() => setShow(!show)}
        >
          <TopologyIcon name="layer" />
          {t('topoDelegation')}
          <b>{links.length}</b>
        </button>
        <div className="rt-map-search">
          <TopologyIcon name="search" />
          <input
            type="search"
            aria-label={t('topoSearch')}
            placeholder={t('topoSearch')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                findNext()
              }
            }}
          />
          {keyword && (
            <>
              <small aria-live="polite">{marked < 0 ? results.length : marked + 1 + '/' + results.length}</small>
              {control('next', t('topoNext'), findNext, !results.length)}
            </>
          )}
        </div>
        {control(expanded ? 'restore' : 'expand', t(expanded ? 'topoRestore' : 'topoExpand'), () =>
          setExpanded(!expanded),
        )}
      </div>
      <div className="rt-map-space">
        <div className="rt-map-canvas" ref={camera.panel} {...camera.events}>
          <div className="rt-map-stage" style={{ width: plan.w, height: plan.h, transform: camera.transform }}>
            <svg className="rt-map-links" aria-hidden="true" viewBox={`0 0 ${plan.w} ${plan.h}`}>
              <defs>
                {['active', 'wait', 'done'].map((kind) => (
                  <marker
                    key={kind}
                    id={marker + kind}
                    orient="auto"
                    markerWidth="9"
                    markerHeight="9"
                    refX="9"
                    refY="4.5"
                    markerUnits="userSpaceOnUse"
                  >
                    <path className={'rt-map-arrow ' + kind} d="M0 0L9 4.5 0 9 2 4.5Z" />
                  </marker>
                ))}
              </defs>
              {Array.from(plan.positions.values()).map((p) => {
                const parentId = tree.nodes.get(p.id)?.parent
                const from = parentId && plan.positions.get(parentId)
                if (!from) return null
                return (
                  <path
                    key={p.id}
                    className="rt-map-line"
                    data-trail={p.id === active || trail.has(p.id) || parentId === active || undefined}
                    d={reporting(from, p)}
                  />
                )
              })}
              {show &&
                Array.from(edges.values()).map((d) => {
                  const a = plan.positions.get(d.fromSeatId),
                    b = plan.positions.get(d.toSeatId)
                  if (!a || !b) return null
                  const kind =
                    d.waitingUser || tasks.pendingApprovalSeatIds.includes(d.toSeatId)
                      ? 'wait'
                      : d.settledBuffered
                        ? 'done'
                        : 'active'
                  return (
                    <path
                      key={d.delegationId}
                      className={'rt-map-flow ' + kind}
                      d={route(a, b, tree, plan.w)}
                      markerEnd={`url(#${marker + kind})`}
                    />
                  )
                })}
            </svg>
            {members.map((m) => {
              const n = tree.nodes.get(m.id)!,
                pos = plan.positions.get(m.id)
              if (!pos) return null
              const collapsed = folded.has(m.id)
              const name = m.name + ' · ' + label(m)
              const manager = n.parent && names.get(n.parent)
              const title = [name, manager && t('topoManager') + ' ' + manager, m.detail]
                .filter(Boolean)
                .join('\n')
              return (
                <div
                  className="rt-map-stop"
                  key={m.id}
                  data-match={matches.has(m.id) || undefined}
                  data-leader={m.lead || undefined}
                  data-state={m.state}
                  style={{ left: pos.x - width / 2, top: pos.y, width, height }}
                >
                  <button
                    type="button"
                    className="rt-map-person"
                    data-seat={m.id}
                    aria-pressed={active === m.id}
                    aria-label={name}
                    title={title}
                    onFocus={(e) => {
                      if (
                        e.currentTarget.matches(':focus-visible') &&
                        e.currentTarget.ownerDocument.activeElement === e.currentTarget
                      ) {
                        const panel = camera.panel.current
                        if (!panel) return
                        const rect = e.currentTarget.getBoundingClientRect(),
                          box = panel.getBoundingClientRect()
                        if (
                          rect.left < box.left ||
                          rect.right > box.right ||
                          rect.top < box.top ||
                          rect.bottom > box.bottom
                        )
                          camera.locate(pos)
                      }
                    }}
                    onClick={() => onSelect(m.id)}
                    onDoubleClick={() => onChat(m.id)}
                  >
                    {m.roleId ? (
                      <RoleAvatar roleId={m.roleId} name={m.name} />
                    ) : (
                      <span
                        className="rt-avatar"
                        data-initial={Array.from(m.name)[0] ?? '?'}
                        aria-hidden="true"
                      />
                    )}
                    <span className="rt-map-copy">
                      <strong>{m.name}</strong>
                      <span>
                        <i />
                        {label(m)}
                      </span>
                    </span>
                    {m.lead && (
                      <span className="rt-map-crown" title={t('leader')}>
                        <TopologyIcon name="crown" />
                      </span>
                    )}
                  </button>
                  {n.children.length > 0 && (
                    <button
                      className="rt-map-fold"
                      type="button"
                      aria-expanded={!collapsed}
                      title={t(collapsed ? 'topoOpen' : 'topoFold')}
                      aria-label={t(collapsed ? 'topoOpen' : 'topoFold') + ' · ' + m.name}
                      onClick={() => toggle(m.id)}
                    >
                      <TopologyIcon name={collapsed ? 'plus' : 'minus'} />
                      {n.children.length}
                    </button>
                  )}
                </div>
              )
            })}
          </div>
          {!members.length && <div className="rt-map-empty">{t('topoEmpty')}</div>}
        </div>
        <div className="rt-map-legend">
          <i />
          {t('topoReports')}
          {show && (
            <>
              <i />
              {t('topoDelegation')}
            </>
          )}
        </div>
        <div className="rt-map-actions">
          {folded.size > 0 && control('unfold', t('topoAll'), () => setFolded(new Set()))}
          {control('locate', t('topoLocate'), () => focus && camera.locate(focus), !focus)}
          {control('minus', t('topoOut'), () => camera.zoom(0.8))}
          <button
            className="rt-map-scale"
            type="button"
            onClick={camera.fit}
            title={t('topoFit')}
            aria-label={t('topoFit')}
          >
            {Math.round(camera.scale * 100)}%
          </button>
          {control('plus', t('topoIn'), () => camera.zoom(1.25))}
          {control('fit', t('topoReset'), camera.fit)}
        </div>
      </div>
      {chosen && (
        <div className="rt-map-footer">
          <div className="rt-map-meta">
            <div>
              <strong title={chosen.name}>{chosen.name}</strong>
              <small>{chosen.lead ? t('leader') : t('topoManager')}</small>
              {!chosen.lead &&
                (parent ? (
                  <button type="button" onClick={() => visit(parent)} title={names.get(parent)}>
                    {names.get(parent)}
                  </button>
                ) : (
                  <span>—</span>
                ))}
            </div>
            <div className="rt-map-sub" aria-live="polite">
              {selectedLink && (
                <button
                  type="button"
                  className="rt-map-connection"
                  title={t('topoLocate')}
                  onClick={() =>
                    visit(selectedLink.fromSeatId === active ? selectedLink.toSeatId : selectedLink.fromSeatId)
                  }
                >
                  {linkStatus} · {names.get(selectedLink.fromSeatId)} → {names.get(selectedLink.toSeatId)}
                </button>
              )}
              {connected.length > 1 && (
                <button
                  type="button"
                  aria-label={t('topoNextEdge')}
                  onClick={() =>
                    setDetail(connected[(connected.indexOf(selectedLink) + 1) % connected.length].delegationId)
                  }
                >
                  {connected.indexOf(selectedLink) + 1}/{connected.length} ›
                </button>
              )}
              <span title={currentTask}>{currentTask || label(chosen)}</span>
            </div>
          </div>
          {control('tasks', t('teamPanel'), () => {
            setExpanded(false)
            onTasks()
          })}
          <button
            type="button"
            className="rt-map-chat"
            aria-label={t('officeChat')}
            onClick={() => {
              setExpanded(false)
              onChat(chosen.id)
            }}
          >
            <TopologyIcon name="chat" />
            <span>{t('officeChat')}</span>
          </button>
        </div>
      )}
    </section>
  )
}
