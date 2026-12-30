import { useRef, useState, type DragEvent } from 'react'
import { IconChevronDownOutlineRegular, IconTrashOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { roleNameKey } from '../../shared/index.js'
import { emptyRoleLayout, type RoleGroup, type RoleLayout } from '../../shared/role-layout.js'
import { Modal, Notice, useAction, useLoad, useUi } from '../ui.js'
import { RoleAvatar } from './RoleAvatar.js'
import type { LibraryRole } from './RoleLibrary.js'

// A missing ID may be a removed role. Anything new (including a promoted
// temporary seat) remains visible even if the layout predates its creation.
export function roleSections(layout: RoleLayout, ids: Iterable<string>, ungrouped: string) {
  const remaining = new Set(ids)
  const sections = layout.groups.map(group => ({
    ...group, roles: group.roles.filter(id => remaining.delete(id)),
  }))
  const rest = layout.ungrouped.filter(id => remaining.delete(id))
  return [...sections, { id: '', name: ungrouped, roles: [...rest, ...remaining] }]
}

// Use the original target slot so dragging down to the last row reaches the end.
function reposition(sections: RoleGroup[], id: string, destination: string, targetId?: string) {
  const target = sections.find(group => group.id === destination)
  if (!target || id === targetId || !sections.some(group => group.roles.includes(id))) return sections
  const slot = targetId ? target.roles.indexOf(targetId) : target.roles.length
  if (slot < 0 || (!targetId && target.roles.at(-1) === id)) return sections
  return sections.map(group => {
    const roles = group.roles.filter(other => other !== id)
    if (group === target) roles.splice(slot, 0, id)
    return { ...group, roles }
  })
}

export function useRoleDirectory(roles: LibraryRole[]) {
  const { call, t } = useUi()
  const remote = useLoad('role-layout', () => call('getRoleLayout', {}), 10000)
  const action = useAction()
  const [conflict, setConflict] = useState(false)
  const [saved, setSaved] = useState<RoleLayout>()
  const [target, open] = useState<string | null>(null)
  const current = remote.data?.groups ? remote.data : emptyRoleLayout()
  const layout = saved && saved.revision > current.revision ? saved : current
  const byId = new Map(roles.map(role => [role.id, role]))
  const sections = roleSections(layout, byId.keys(), t('roleUngrouped'))
  const close = () => open(null)
  return {
    sections, byId, open, busy: action.busy,
    error: conflict ? t('roleLayoutChanged') : action.error,
    move: !remote.data?.groups || action.busy || target !== null ? undefined :
      (id: string, destination: string, targetId?: string) => {
        const moved = reposition(sections, id, destination, targetId)
        if (moved === sections) return
        setConflict(false)
        void action.run(async () => {
          const next = await call('saveRoleLayout', {
            revision: layout.revision, groups: moved.slice(0, -1), ungrouped: moved.at(-1)!.roles,
          })
          if (next) setSaved(next)
          else { setConflict(true); remote.refresh() }
        })
      },
    editor: target === null ? null : !remote.data
      ? <Modal title={t('organizeRoles')} close={close}>
          <Notice>{remote.error || t('loading')}</Notice>
          {remote.error && <button onClick={remote.refresh}>{t('retry')}</button>}
        </Modal>
      : <RoleOrganizer initial={sections} revision={layout.revision} byId={byId} target={target}
          close={close} reload={remote.refresh} saved={next => {
            setSaved(next); setConflict(false); action.clear(); close()
          }} />,
  }
}

function shifted<T>(items: T[], index: number, offset: number) {
  const copy = items.slice()
  copy.splice(index + offset, 0, ...copy.splice(index, 1))
  return copy
}

function OrderButtons({ name, index, total, move }: {
  name: string; index: number; total: number; move(offset: number): void
}) {
  const { t } = useUi()
  return <span className="rt-sort-buttons">
    {([-1, 1] as const).map(step => {
      const label = t(step < 0 ? 'roleMoveUp' : 'roleMoveDown') + ' · ' + name
      return <button type="button" key={step} disabled={index + step < 0 || index + step >= total}
        aria-label={label} title={label} onClick={() => move(step)}>
        <IconChevronDownOutlineRegular size={15} />
      </button>
    })}
  </span>
}

function RoleOrganizer({ initial, revision, byId, target, close, saved, reload }: {
  initial: RoleGroup[]; revision: number; byId: Map<string, LibraryRole>; target: string
  close(): void; saved(next: RoleLayout): void; reload(): void
}) {
  const { t, call, language } = useUi()
  const action = useAction()
  const base = useRef(revision)
  const [sections, setSections] = useState(initial)
  const [newName, setNewName] = useState('')
  const [stale, setStale] = useState(false)
  const [drag, setDrag] = useState<string>()
  const [over, setOver] = useState<string>()
  const custom = sections.slice(0, -1)
  const rest = sections.at(-1)!
  const names = sections.map(group => roleNameKey(group.name))
  const duplicate = new Set(names).size !== names.length
  const inUse = names.includes(roleNameKey(newName))
  const valid = !duplicate && names.every(Boolean)
  const nameOf = (id: string) => byId.get(id)?.name ?? id
  function edit(id: string, patch: Partial<RoleGroup>) {
    setSections(sections.map(group => group.id === id ? { ...group, ...patch } : group))
  }
  function moveRole(id: string, destination: string, targetId?: string) {
    setSections(reposition(sections, id, destination, targetId))
  }
  function dropZone(group: RoleGroup, targetId?: string) {
    const key = group.id + '/' + (targetId ?? '')
    const from = drag && over === key ? group.roles.indexOf(drag) : -1
    const after = targetId && from >= 0 && from < group.roles.indexOf(targetId)
    return {
      'data-drop': over === key && targetId !== drag ? (after ? 'after' : 'before') : undefined,
      onDragOver(event: DragEvent) {
        if (!drag) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(key)
      },
      onDrop(event: DragEvent) {
        if (!drag) return
        event.preventDefault()
        moveRole(drag, group.id, targetId)
        setDrag(undefined)
        setOver(undefined)
      },
    }
  }
  function add() {
    if (!newName.trim() || inUse || custom.length >= 256) return
    const id = 'g-' + crypto.getRandomValues(new Uint32Array(3)).join('-')
    setSections([...custom, { id, name: newName.trim(), roles: [] }, rest])
    setNewName('')
  }
  const submit = () => action.run(async () => {
    const next = await call('saveRoleLayout', {
      revision: base.current,
      groups: custom.map(group => ({ ...group, name: group.name.trim() })),
      ungrouped: rest.roles,
    })
    if (!next) { setStale(true); reload(); return }
    saved(next)
  })
  return <Modal title={t('organizeRoles')} close={close} locked={action.busy}>
    <div className="rt-organizer">
      <small>{t('roleOrganizeHint')}</small>
      <div className="rt-organizer-add">
        <input aria-label={t('newRoleGroup')} placeholder={t('newRoleGroup')} value={newName} maxLength={48}
          onChange={event => setNewName(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add() }
          }} />
        <button disabled={!newName.trim() || inUse || custom.length >= 256} onClick={add}>{t('add')}</button>
        <button onClick={() => setSections(sections.map(group => ({
          ...group, roles: [...group.roles].sort((a, b) => nameOf(a).localeCompare(nameOf(b), language, { numeric: true })),
        })))}>{t('sortRolesByName')}</button>
      </div>
      <Notice>{duplicate || inUse ? t('duplicateRoleGroup') : action.error}</Notice>
      <div className="rt-organizer-scroll">
        {sections.map((section, i) => <section key={section.id} className="rt-organizer-section">
          <header {...dropZone(section)}>
            {section.id ? <>
              <input value={section.name} maxLength={48} aria-label={t('roleGroupName') + ' ' + (i + 1)}
                onChange={event => edit(section.id, { name: event.target.value })} />
              <small>{section.roles.length}</small>
              <OrderButtons name={section.name} index={i} total={custom.length}
                move={step => setSections([...shifted(custom, i, step), rest])} />
              <button aria-label={t('removeRoleGroup') + ' · ' + section.name} title={t('removeRoleGroup')}
                onClick={() => setSections([...custom.filter(g => g !== section),
                  { ...rest, roles: rest.roles.concat(section.roles) }])}>
                <IconTrashOutlineRegular size={15} />
              </button>
            </> : <strong>{section.name} · {section.roles.length}</strong>}
          </header>
          {section.roles.map((id, index) => <div key={id} className="rt-organizer-role" draggable
            data-drag={drag === id || undefined} {...dropZone(section, id)}
            onDragStart={event => {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData('text/plain', id)
              setDrag(id)
            }}
            onDragEnd={() => { setDrag(undefined); setOver(undefined) }}>
            <RoleAvatar roleId={id} name={nameOf(id)} />
            <span className="rt-organizer-name" title={nameOf(id)}>{nameOf(id)}</span>
            <select aria-label={t('roleGroup') + ' · ' + nameOf(id)} value={section.id}
              autoFocus={target === id} onChange={event => moveRole(id, event.target.value)}>
              {sections.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
            </select>
            <OrderButtons name={nameOf(id)} index={index} total={section.roles.length}
              move={step => edit(section.id, { roles: shifted(section.roles, index, step) })} />
          </div>)}
        </section>)}
      </div>
      <Notice>{stale && t('roleLayoutChanged')}</Notice>
      <footer>
        <button disabled={action.busy} onClick={close}>{t('cancel')}</button>
        {stale ? <button onClick={() => {
          if (revision === base.current) { reload(); return }
          setSections(initial); base.current = revision; setStale(false); setNewName('')
        }}>{t('reloadRoleLayout')}</button>
        : <button disabled={action.busy || !valid || !!newName.trim()} onClick={submit}>{t('save')}</button>}
      </footer>
    </div>
  </Modal>
}
