import type { FederationRuntime } from './federation/runtime.js'
import type { TeamRuntime } from './team-runtime/index.js'
import { defaultOffice } from '../shared/index.js'
import type { LiveState } from '../shared/office-live.js'

// Use the in-memory team view. No chat, session replay, legacy recovery or read receipts.
export function officeSource(runtime: TeamRuntime, fed: FederationRuntime) {
  return async (id: string) => {
    const federated = fed.hasRun(id)
    const team = federated ? fed.legacyTeam(id) : runtime.getTeam(id)
    if (team.run.status !== 'active') return null
    const activity = federated ? fed.activity(id) : undefined
    const pending = new Set(
      runtime.native.ctx
        .get('typertGateway')
        ?.getPendingRemoteEvents()
        .filter((e) => e.event === 'approval/request')
        .map((e) => String(e.agentId)),
    )
    const edges = federated ? await fed.projectActiveDelegations(id) : []
    // The direction of a staged report is the reverse of its parent delegation.
    // Deliberately discard summaries, paths, task IDs and actual delivery IDs.
    const links = edges.map((e) =>
      e.settledBuffered
        ? { from: e.toSeatId, to: e.fromSeatId, report: true }
        : { from: e.fromSeatId, to: e.toSeatId },
    )
    const members = team.seats
      .filter((s) => !s.removedAt && !s.joining && !s.removing && s.status !== 'archived')
      .map((s) => {
        const key = s.seatId
        const state: LiveState =
          s.status === 'resetting'
            ? 'resetting'
            : pending.has(s.currentSessionId) || activity?.pendingApprovalSeatIds.includes(key)
              ? 'seatApproval'
              : activity?.backgroundJobSeatIds.includes(key)
                ? 'seatBackgroundJob'
                : activity?.runningSeatIds.includes(key) || runtime.native.isSeatRunning(s.currentSessionId)
                  ? 'seatWorking'
                  : links.some((l) => l.from === key && !l.report)
                    ? 'seatDelegated'
                    : 'seatIdle'
        return {
          id: key,
          generation: s.currentGeneration,
          name: s.displayName,
          state,
          lead: team.run.leaderSeatId === key,
        }
      })
    if (!members.length) return null
    const { room, cast, view } = runtime.index.offices.get(id) ?? defaultOffice
    return { look: { room, cast, view }, members, links }
  }
}
export type OfficeSource = ReturnType<typeof officeSource>
