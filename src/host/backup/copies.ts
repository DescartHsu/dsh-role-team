import { fileId, roleNameKey } from '../../shared/index.js'
import { digest, serializeMarkdown } from '../role-store/markdown.js'
import type { RoleStore } from '../role-store/index.js'
import { head, type Bundle, type Role } from './data.js'
import { checkCard } from './capture.js'

// A recovery copy is a new identity. Never attach old sessions, permissions
// granted by contacts, live work, or another person's remote address to it.
export async function asCopies(store: RoleStore, source: Bundle, hash: string): Promise<Bundle> {
  const rows = await store.listRoles()
  const taken = new Set(rows.map((s) => roleNameKey(store.published(s.roleId)?.role.meta.name ?? '')))
  const reserved = new Set(rows.map((s) => s.roleId))
  const roles: Role[] = []
  for (const original of source.roles) {
    const card = checkCard(original)
    const name = card.meta.name
    let suffix = 2
    let label = name + ' · ' + suffix
    while (taken.has(roleNameKey(label))) label = name + ' · ' + ++suffix
    taken.add(roleNameKey(label))
    let id: string
    do {
      id = fileId.parse('role-' + digest(JSON.stringify([hash, original.id, suffix++])).slice(0, 32))
    } while (reserved.has(id) || (await store.isRetired(id)))
    reserved.add(id)
    const versions = original.versions.map((v) => ({
      ...v,
      roleId: id,
      role: { meta: { ...v.role.meta, id, name: label }, body: v.role.body },
    }))
    const text = serializeMarkdown({ ...card.meta, id, name: label }, card.body)
    const role: Role = {
      id,
      versions,
      card: text,
      memories: original.memories,
      knowledge: original.knowledge,
      avatar: original.avatar && { ...original.avatar, roleId: id },
      study: original.study && { ...original.study, roleId: id },
      model: original.model && { ...original.model, roleId: id },
    }
    head(role).sourceHash = digest(
      JSON.stringify([['role.md', digest(text)], ...role.memories.map((m) => [m.id, digest(m.text)])]),
    )
    roles.push(role)
  }
  return {
    ...source,
    roles,
    layout: { revision: 0, groups: [], ungrouped: roles.map((r) => r.id) },
    teams: [],
    sessions: [],
    missing: [],
    training: [],
    discussions: [],
    offices: [],
    costumes: [],
    parts: [],
    presets: [],
  }
}
