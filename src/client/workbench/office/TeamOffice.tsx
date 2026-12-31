import { useUi, useLoad, type Seat, type Team } from '../../ui.js'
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
  const floor = Math.floor(
    Math.max(
      0,
      seats.findIndex((s) => s.seatId === target),
    ) / capacity,
  )
  const ids = new Set(seats.slice(floor * capacity, (floor + 1) * capacity).map((s) => s.seatId))
  const custom = team.office?.models.filter((m) => ids.has(m.seatId)) ?? []
  const art = useLoad(
    JSON.stringify([runId, custom]),
    async () =>
      new Map(
        await Promise.all(
          custom.map(async (m) => [m.seatId, await call('getOfficeModel', { runId, ...m })] as const),
        ),
      ),
  )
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
      art: art.data?.get(id) ?? undefined,
      figure: team.office?.figures?.find((f) => f.seatId === id)?.figure,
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
      settings={team.office}
      artError={!!art.error}
      save={
        running && current
          ? async (draft) => {
              await call('saveOffice', {
                runId,
                ...draft.look,
                ...(draft.figure !== undefined && {
                  figureChange: { seatId: draft.seatId, figure: draft.figure },
                }),
                ...(draft.model !== undefined && {
                  change: { seatId: draft.seatId, model: draft.model },
                }),
              })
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
