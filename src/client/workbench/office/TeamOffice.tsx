import { useEffect, useState } from 'react'
import { useUi, type Team } from '../../ui.js'
import { stageMesh, readMesh, loadAssets, readAsset, type Asset, type AssetRef } from './assets.js'
import { capacity } from './scene.js'
import { RoleAvatar } from '../../roles/RoleAvatar.js'
import { useTeamActivity, type TeamViewProps } from '../team-activity.js'
import { OfficeView, type Member } from './OfficeView.js'

function useOfficeAssets<R extends AssetRef, T>(
  runId: string,
  refs: R[],
  retry: number,
  read: (ref: R, signal: AbortSignal) => Promise<T>,
) {
  const key = JSON.stringify([runId, refs, retry])
  const [loaded, setLoaded] = useState<{ runId: string; key: string; items: Map<string, Asset<T>> }>()
  const previous = loaded?.runId === runId ? loaded.items : undefined
  useEffect(() => {
    const controller = new AbortController()
    void loadAssets(refs, read, previous, controller.signal).then((items) => {
      if (!controller.signal.aborted) setLoaded({ runId, key, items })
    })
    return () => controller.abort()
  }, [key])
  return {
    pending: refs.length > 0 && loaded?.key !== key,
    remember({ seatId, revision }: R, data: T) {
      setLoaded((current) => {
        const items = new Map(current?.runId === runId ? current.items : undefined)
        items.set(seatId, { revision, data })
        return { runId, key: current?.key ?? '', items }
      })
    },
    get(id: string) {
      const asset = previous?.get(id)
      if (asset && refs.some((ref) => ref.seatId === id && ref.revision === asset.revision)) return asset
    },
  }
}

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
}: TeamViewProps & { refresh(): void }) {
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
  const [retry, setRetry] = useState(0)
  const art = useOfficeAssets(runId, custom, retry, (m, signal) =>
    readAsset(() => call('getOfficeModel', { runId, ...m }), signal),
  )
  const models = office?.meshes?.filter((m) => ids.has(m.seatId)) ?? []
  const meshes = useOfficeAssets(runId, models, retry, (m, signal) => readMesh(call, runId, m, signal))
  const { members: roster, delegations, running } = useTeamActivity({ team, seats, tasks, busy, jobs })
  const members: Member[] = roster.map((member) => {
    const { id } = member
    const mesh = meshes.get(id)
    const image = art.get(id)
    return {
      ...member,
      mesh: mesh?.data,
      meshIssue: mesh?.issue,
      hasMesh: models.some((m) => m.seatId === id),
      art: image?.data,
      artIssue: image?.issue,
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
      reports={running ? ()=>call('officeReports',{runId}) : undefined}
      manage={running ? command=>call('officeLive',{runId,command}) : undefined}
      handoffs={delegations.map(d=>({
        from: d.settledBuffered?d.toSeatId:d.fromSeatId,
        to: d.settledBuffered?d.fromSeatId:d.toSeatId,
        report:d.settledBuffered, id:d.delegationId, summary:d.summary,
      }))}
      members={members}
      selected={target}
      links={links}
      settings={office}
      retryAssets={() => setRetry((n) => n + 1)}
      retrying={art.pending || meshes.pending}
      save={
        running && current
          ? async (draft, progress) => {
              const ticket = draft.mesh
                ? await stageMesh(call, { runId, seatId: draft.seatId }, draft.mesh, progress)
                : null
              const value = await call('saveOffice', {
                ...(draft.mesh !== undefined && {
                  meshChange: { seatId: draft.seatId, ticket },
                }),
                runId,
                ...draft.look,
                ...(draft.figure !== undefined && {
                  figureChange: { seatId: draft.seatId, figure: draft.figure },
                }),
                ...(draft.model !== undefined && {
                  change: { seatId: draft.seatId, model: draft.model },
                }),
              }).catch(async (error) => {
                // The host might have committed the model before the connection
                // dropped. Verify the saved bytes instead of replaying a write.
                if (!draft.mesh || draft.figure !== undefined || draft.model !== undefined) throw error
                const saved = (await call('getTeam', { runId })).office
                const ref = saved?.meshes?.find((m) => m.seatId === draft.seatId)
                if (
                  !saved ||
                  !ref ||
                  models.some((m) => m.revision === ref.revision) ||
                  saved.view !== draft.look.view ||
                  saved.room !== draft.look.room ||
                  saved.cast !== draft.look.cast
                )
                  throw error
                const { bytes } = await readMesh(call, runId, ref)
                const expected = draft.mesh.bytes
                if (bytes.length !== expected.length || !bytes.every((byte, i) => byte === expected[i]))
                  throw error
                return saved
              })
              const ref = value.meshes?.find((m) => m.seatId === draft.seatId)
              if (draft.mesh && ref) meshes.remember(ref, { ...draft.mesh, revision: ref.revision })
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
