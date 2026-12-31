import { defineDomain, domainTable, type Domain, type KvTable } from '@deepseek-ai/dsh-storage-domain'
import type { z } from 'zod'
import { indexRecords } from '../../shared/index.js'

export const teamDomain = defineDomain({
  name: 'role_team',
  version: 1,
  tables: {
    remote_broker: domainTable(indexRecords.remote_broker),
    remote_roles: domainTable(indexRecords.remote_roles),
    team_schedules: domainTable(indexRecords.team_schedules),
    role_activity: domainTable(indexRecords.role_activity),
    role_avatars: domainTable(indexRecords.role_avatars),
    role_exchange: domainTable(indexRecords.role_exchange),
    role_discussions: domainTable(indexRecords.role_discussions),
    role_study: domainTable(indexRecords.role_study),
    role_models: domainTable(indexRecords.role_models),
    team_runs: domainTable(indexRecords.team_runs),
    team_offices: domainTable(indexRecords.team_offices),
    team_costumes: domainTable(indexRecords.team_costumes),
    team_office_parts:domainTable(indexRecords.team_office_parts),
    team_seats: domainTable(indexRecords.team_seats),
    seat_generations: domainTable(indexRecords.seat_generations),
    training_sessions: domainTable(indexRecords.training_sessions),
  },
})

function records<T>(table: KvTable<string, T>, schema: z.ZodType<T>, keyOf: (row: T) => string) {
  return {
    get: (key: string) => structuredClone(table.get(key)),
    list: () => Array.from(table.entries(), ([, row]) => structuredClone(row)),
    put(input: T) {
      const row = schema.parse(input)
      return table.put(keyOf(row), row)
    },
    delete: (key: string) => table.delete(key),
    update(key: string, change: (value: T) => T) {
      return table
        .update(key, (row) => {
          const next = schema.parse(change(structuredClone(row)))
          if (keyOf(next) !== key) throw new Error('Record identity cannot change during update')
          return next
        })
        .then((value) => structuredClone(value))
    },
  }
}

export type Index = ReturnType<typeof repository>
export function generationKey(seatId: string, generation: number) {
  return JSON.stringify([seatId, generation])
}

export function repository(domain: Domain<typeof teamDomain>) {
  const runs = records(domain.table('team_runs'), indexRecords.team_runs, r => r.runId)
  return {
    schedules: records(domain.table('team_schedules'), indexRecords.team_schedules, r => r.scheduleId),
    offices: records(domain.table('team_offices'), indexRecords.team_offices, r => r.runId),
    costumes: records(domain.table('team_costumes'), indexRecords.team_costumes, r => r.revision),
    officeParts:records(domain.table('team_office_parts'),indexRecords.team_office_parts,r=>r.id),
    activity: records(domain.table('role_activity'), indexRecords.role_activity, r => r.roleId),
    broker: records(domain.table('remote_broker'), indexRecords.remote_broker, () => 'mqtt'),
    chats: records(domain.table('remote_roles'), indexRecords.remote_roles, r => r.roleId),
    avatars: records(domain.table('role_avatars'), indexRecords.role_avatars, r => r.roleId),
    exchange: records(domain.table('role_exchange'), indexRecords.role_exchange, r => r.roleId),
    discussions: records(domain.table('role_discussions'), indexRecords.role_discussions, r => r.id),
    study: records(domain.table('role_study'), indexRecords.role_study, r => r.roleId),
    models: records(domain.table('role_models'), indexRecords.role_models, (r) => r.roleId),
    runs: { ...runs, update: (key: string, change: Parameters<typeof runs.update>[1]) =>
      runs.update(key, row => ({ ...change(row), updatedAt: new Date().toISOString() })) },
    seats: records(domain.table('team_seats'), indexRecords.team_seats, (r) => r.seatId),
    generations: records(domain.table('seat_generations'), indexRecords.seat_generations, (r) =>
      generationKey(r.seatId, r.generation),
    ),
    training: records(
      domain.table('training_sessions'),
      indexRecords.training_sessions,
      (r) => r.trainingId,
    ),
  }
}
