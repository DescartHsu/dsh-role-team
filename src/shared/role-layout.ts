import { z } from 'zod'
import { fileId, roleNameKey } from './index.js'

const roleIds = z.array(fileId).max(10000)
export const roleLayout = z.strictObject({
  revision: z.int().nonnegative(),
  groups: z.array(z.strictObject({
    id: fileId,
    name: z.string().trim().min(1).max(48),
    roles: roleIds,
  })).max(256),
  ungrouped: roleIds,
}).refine(({ groups, ungrouped }) => {
  const ids = groups.flatMap(group => group.roles).concat(ungrouped)
  return ids.length <= 10000 && new Set(ids).size === ids.length
    && new Set(groups.map(group => group.id)).size === groups.length
    && new Set(groups.map(group => roleNameKey(group.name))).size === groups.length
}, 'Duplicate group or role in library layout')

export type RoleLayout = z.infer<typeof roleLayout>
export type RoleGroup = RoleLayout['groups'][number]
export const emptyRoleLayout = (): RoleLayout => ({ revision: 0, groups: [], ungrouped: [] })
