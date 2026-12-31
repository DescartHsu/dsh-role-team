import type { Seat, Team } from '../ui.js'
import { type SeatActivityState, useOfficeActivity } from './activity.js'
import { taskOwner, type useTeamTasks } from './TaskBoard.js'

export type TeamViewProps = {
  team: Team
  seats: Seat[]
  tasks: ReturnType<typeof useTeamTasks>
  busy: ReadonlySet<string>
  jobs: ReadonlySet<string>
  target: string
  onSelect(id: string): void
  onChat(id: string): void
  onTasks(): void
}

// Both visual views consume the board's existing snapshots. Neither opens
// a chat, requests a read receipt, or starts an independent task poll.
export function useTeamActivity({
  team,
  seats,
  tasks,
  busy,
  jobs,
}: Pick<TeamViewProps, 'team' | 'seats' | 'tasks' | 'busy' | 'jobs'>) {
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
  const members = seats.map((s, i) => {
    const id = s.seatId
    const incoming = delegations.find((d) => d.toSeatId === id)
    const outgoing = delegations.find((d) => d.fromSeatId === id)
    const attention =
      tasks.pendingApprovalSeatIds.includes(id) || delegations.some((d) => d.toSeatId === id && d.waitingUser)
    const state: SeatActivityState | 'archived' | 'resetting' =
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
      task: owners.get(id),
    }
  })
  return { members, delegations, running }
}
