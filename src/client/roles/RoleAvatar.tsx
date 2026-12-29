import { useMemo, useRef, useSyncExternalStore } from 'react'
import { roleAvatar } from '../../shared/index.js'
import { Notice, useAction, useUi, type Ui } from '../ui.js'

// Share a single read between the role list, profile, transcript and team seats.
// Keep image bytes out of catalog polling and release them with the last subscriber.
type Entry = { image: string | null; listeners: Set<() => void>; changed: boolean }
const stores = new WeakMap<Ui['call'], Map<string, Entry>>()

export function useRoleAvatar(roleId?: string | null) {
  const { call } = useUi()
  const source = useMemo(() => ({
    read: () => roleId ? stores.get(call)?.get(roleId)?.image ?? null : null,
    subscribe(listener: () => void) {
      if (!roleId) return () => {}
      const store = stores.get(call) ?? new Map<string, Entry>()
      stores.set(call, store)
      const current = store.get(roleId)
      const entry: Entry = current ?? { image: null, listeners: new Set(), changed: false }
      entry.listeners.add(listener)
      if (!current) {
        store.set(roleId, entry)
        void call('getRoleAvatar', { roleId }).then(image => {
          if (entry.changed || !roleAvatar.safeParse(image).success) return
          entry.image = image
          entry.listeners.forEach(fn => fn())
        }).catch(() => {}) // Avatar loading never blocks the conversation.
      }
      return () => {
        entry.listeners.delete(listener)
        if (!entry.listeners.size) store.delete(roleId)
      }
    },
  }), [call, roleId])
  return useSyncExternalStore(source.subscribe, source.read, source.read)
}

export async function saveRoleAvatar(call: Ui['call'], roleId: string, avatar: string | null) {
  await call('setRoleAvatar', { roleId, avatar })
  const entry = stores.get(call)?.get(roleId)
  if (entry) {
    entry.changed = true
    entry.image = avatar
    entry.listeners.forEach(fn => fn())
  }
}

const colors = ['#3266a6', '#08756d', '#8554a1', '#a24861', '#9a571b', '#476433']
function Portrait({ name, id, image }: { name: string; id: string; image: string | null }) {
  let hash = 0
  for (const c of id) hash = (hash * 31 + c.charCodeAt(0)) >>> 0
  return <span className="rt-avatar" aria-hidden="true"
    style={{ backgroundColor: image ? undefined : colors[hash % colors.length] }}
    data-initial={image ? undefined : Array.from(name.trim())[0]?.toUpperCase() || '?'}>
    {image && <img alt="" src={image} />}
  </span>
}

export function RoleAvatar({ roleId, name }: { roleId: string; name: string }) {
  return <Portrait id={roleId} name={name} image={useRoleAvatar(roleId)} />
}

async function thumbnail(file: File, error: string) {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 8 * 1024 * 1024)
    throw new Error(error)
  try {
    const bitmap = await createImageBitmap(file)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 160
      const ctx = canvas.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      const side = Math.min(bitmap.width, bitmap.height)
      ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 160, 160)
      return roleAvatar.parse(canvas.toDataURL('image/png'))
    } finally {
      bitmap.close()
    }
  } catch {
    throw new Error(error)
  }
}

type AvatarProps = { name: string } & (
  | { roleId: string }
  | { draft: string | null; setDraft: (value: string | null) => void; busy: boolean; onBusy: (busy: boolean) => void }
)

export function AvatarEditor(props: AvatarProps) {
  const { t, call } = useUi()
  const action = useAction()
  const input = useRef<HTMLInputElement>(null)
  const roleId = 'roleId' in props ? props.roleId : undefined
  const saved = useRoleAvatar(roleId)
  const image = 'draft' in props ? props.draft : saved
  const disabled = action.busy || ('busy' in props && props.busy)
  function change(file: File | null) {
    void action.run(async () => {
      if ('onBusy' in props) props.onBusy(true)
      try {
        const avatar = file ? await thumbnail(file, t('avatarInvalid')) : null
        if ('roleId' in props) await saveRoleAvatar(call, props.roleId, avatar)
        else props.setDraft(avatar)
      } finally {
        if ('onBusy' in props) props.onBusy(false)
      }
    })
  }
  return <div className="rt-avatar-editor" role="group" aria-label={t('avatar')} onDoubleClick={e => e.stopPropagation()}>
    <Portrait name={props.name} id={roleId ?? props.name} image={image} />
    <div>
      <input ref={input} hidden type="file" accept="image/png,image/jpeg,image/webp" aria-label={t('avatar')}
        disabled={disabled} onChange={e => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) change(file)
        }} />
      <button type="button" disabled={disabled} onClick={() => input.current?.click()}>
        {t(image ? 'avatarChange' : 'avatarUpload')}
      </button>
      {image && <button type="button" disabled={disabled} onClick={() => change(null)}>{t('avatarRemove')}</button>}
      <small>{t('avatarHint')}</small>
      <Notice>{action.error}</Notice>
    </div>
  </div>
}
