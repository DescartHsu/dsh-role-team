import { useEffect, useState } from 'react'
import { useUi, useLoad, type Seat, type Team } from '../../ui.js'
import { encodeModel, fetchMesh } from './assets.js'
import { capacity } from './scene.js'
import { RoleAvatar } from '../../roles/RoleAvatar.js'
import { useOfficeActivity } from '../activity.js'
import { taskOwner, type useTeamTasks } from '../TaskBoard.js'
import { OfficeView, type Member } from './OfficeView.js'

type Data = ReturnType<typeof useTeamTasks>
export function TeamOffice({
  team,
  seats,
  tasks,
  busy,
  jobs,
  target,
  onSelect,
  onChat,
  onTasks,
  refresh,
}: {
  team: Team
  refresh(): void
  seats: Seat[]
  tasks: Data
  busy: ReadonlySet<string>
  jobs: ReadonlySet<string>
  target: string
  onSelect(id: string): void
  onChat(id: string): void
  onTasks(): void
}) {
  const { t, call } = useUi()
  const runId = team.run.runId
  // A second edit can start before getTeam has refreshed. Use the confirmed
  // save response until the host sends a new office snapshot.
  const source = JSON.stringify([runId, team.office])
  const [confirmed, setConfirmed] = useState<{ source: string; value: NonNullable<Team['office']> }>()
  const office = confirmed?.source === source ? confirmed.value : team.office
  useEffect(() => {
    setConfirmed((current) => (current?.source === source ? current : undefined))
  }, [source])
  const floor = Math.floor(
    Math.max(
      0,
      seats.findIndex((s) => s.seatId === target),
    ) / capacity,
  )
  const ids = new Set(seats.slice(floor * capacity, (floor + 1) * capacity).map((s) => s.seatId))
  const custom = office?.models.filter((m) => ids.has(m.seatId)) ?? []
  const art = useLoad(
    JSON.stringify([runId, custom]),
    async () =>
      new Map(
        await Promise.all(
          custom.map(async (m) => [m.seatId, await call('getOfficeModel', { runId, ...m })] as const),
        ),
      ),
  )
  const models = office?.meshes?.filter((m) => ids.has(m.seatId)) ?? []
  const meshes = useLoad(JSON.stringify([runId, models]), async () => {
    const results = await Promise.all(
      models.map(async (m) => {
        const { seatId, revision } = m
        const asset = await fetchMesh(m, (part) =>
          call('readOfficePart', { runId, seatId, revision, part }),
        ).catch(() => undefined)
        return [seatId, asset] as const
      }),
    )
    return new Map(results)
  })
  const activity = useOfficeActivity(
    seats.map((s) => s.currentSessionId),
    busy,
    jobs,
  )
  const running = team.run.status === 'active'
  const delegations = running ? tasks.activeDelegations : []
  const names = new Map(seats.map((s) => [s.seatId, s.displayName]))
  const owners = new Map<string, string>()
  for (const job of tasks.grouped[0]) {
    const owner = taskOwner(job, seats, team.seats)
    if (owner && !owners.has(owner.seatId)) owners.set(owner.seatId, job.subject)
  }
  const members: Member[] = seats.map((s, i) => {
    const id = s.seatId
    const incoming = delegations.find((d) => d.toSeatId === id)
    const outgoing = delegations.find((d) => d.fromSeatId === id)
    const attention =
      tasks.pendingApprovalSeatIds.includes(id) || delegations.some((d) => d.toSeatId === id && d.waitingUser)
    const state =
      !running || s.status === 'archived'
        ? 'archived'
        : s.status === 'resetting'
          ? 'resetting'
          : attention
            ? 'seatApproval'
            : activity[i] === 'seatIdle' && outgoing
              ? 'seatDelegated'
              : activity[i]
    const edge = incoming || outgoing
    const route = edge && [names.get(edge.fromSeatId), names.get(edge.toSeatId)].filter(Boolean).join(' → ')
    const detail = running ? [route, owners.get(id) || edge?.summary].filter(Boolean).join(' · ') : ''
    return {
      id,
      state,
      detail,
      name: s.displayName,
      roleId: s.roleId,
      lead: id === team.run.leaderSeatId,
      mesh: meshes.data?.get(id),
      hasMesh: models.some((m) => m.seatId === id),
      art: art.data?.get(id) ?? undefined,
      figure: office?.figures?.find((f) => f.seatId === id)?.figure,
      custom: custom.some((m) => m.seatId === id),
    }
  })
  const current = members.find((m) => m.id === target) ?? members[0]
  const links = delegations
    .filter((d) => !d.settledBuffered && !d.waitingUser)
    .map((d) => ({ from: d.fromSeatId, to: d.toSeatId }))
  return (
    <OfficeView
      t={t}
      members={members}
      selected={target}
      links={links}
      settings={office}
      artError={!!art.error || !!meshes.error || (!!meshes.data && [...meshes.data.values()].some((v) => !v))}
      save={
        running && current
          ? async (draft) => {
              let ticket: string | undefined
              if (draft.mesh) {
                for (const [part, data] of encodeModel(draft.mesh.bytes).entries()) {
                  ticket = await call('stageOfficeModel', { runId, seatId: draft.seatId, ticket, part, data })
                }
              }
              const value = await call('saveOffice', {
                ...(draft.mesh !== undefined && { meshChange: { seatId: draft.seatId, ticket: ticket ?? null } }),
                runId,
                ...draft.look,
                ...(draft.figure !== undefined && {
                  figureChange: { seatId: draft.seatId, figure: draft.figure },
                }),
                ...(draft.model !== undefined && {
                  change: { seatId: draft.seatId, model: draft.model },
                }),
              })
              setConfirmed({ source, value })
              refresh()
            }
          : undefined
      }
      portrait={current?.roleId && <RoleAvatar roleId={current.roleId} name={current.name} />}
      onSelect={onSelect}
      onChat={onChat}
      onTasks={onTasks}
    />
  )
}
