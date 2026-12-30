import { useEffect, useRef, useState } from 'react'
import { address, room, type ChatEdit, type ChatStatus, type ChatMessage } from '../../shared/role-chat.js'
import { CopyButton, Notice, useAction, useLoad, useUi } from '../ui.js'
import { RoleAvatar } from './RoleAvatar.js'
import { Mark } from '../Mark.js'

type Role = { id: string; name: string }
type Edit = (edit: ChatEdit, after?: () => void) => void
type Profile = ChatStatus['profile']
const stateLabels = { online: 'rcOnline', connecting: 'rcConnecting', off: 'rcOff', error: 'rcError' } as const
const issues = { credentials: 'rcCredentials', model: 'rcModel', transport: 'rcTransport' } as const

export function RemoteChat({ roles }: { roles: Role[] }) {
  const { t } = useUi()
  const [selected, select] = useState('')
  const role = roles.find(r => r.id === selected) ?? roles[0]
  if (!role) return <p className="rt-rc-empty">{t('emptyRoles')}</p>
  return <Channel key={role.id} role={role} roles={roles} select={select} />
}

function Channel({ role, roles, select }: { role: Role; roles: Role[]; select(id: string): void }) {
  const { t, call } = useUi()
  const roleId = role.id
  const [peer, choose] = useState('')
  const action = useAction()
  const history = useRef<{ cursor?: string; messages: ChatMessage[] }>({ messages: [] })
  const { data, error, refresh } = useLoad('remote-chat/' + roleId, async () => {
    const result = await call('remoteChatStatus', { roleId, cursor: history.current.cursor })
    if (result.messages) history.current = { cursor: result.cursor, messages: result.messages }
    return { ...result, messages: result.messages ?? history.current.messages }
  }, 2500)
  const edit: Edit = (value, after) => action.run(async () => {
    await call('remoteChatConfigure', { roleId, edit: value })
    after?.()
    refresh()
  })
  const profile = data?.profile
  const target = profile?.contacts.find(c => c.address === peer) ?? profile?.rooms.find(r => r.id === peer)
  const group = target && 'members' in target ? target : undefined
  const people = group ? group.members.filter(a => a !== profile?.address) : [peer]
  const online = !!data && profile?.enabled && data.state === 'online' && people.every(p =>
    data.online.includes(p) && (!group || profile.contacts.find(c => c.address === p)?.group))
  const [drafts, update] = useState<Record<string, string>>({})
  const text = drafts[peer] ?? ''
  const [turns, limit] = useState(0)
  const open = (id: string) => { choose(id); limit(0); action.clear() }
  const send = () => action.run(async () => {
    await call('remoteChatSend', { roleId, to: peer, text, turns })
    update(prev => ({ ...prev, [peer]: '' }))
    refresh()
  })
  const messages = data?.messages.filter(m => m.conversation === peer) ?? []
  const log = useRef<HTMLDivElement>(null)
  useEffect(() => { if (log.current) log.current.scrollTop = log.current.scrollHeight }, [peer, messages.at(-1)?.id])
  const name = (id: string) => profile?.contacts.find(c => c.address === id)?.name ?? id.slice(0, 12)
  const latest = (id: string) => {
    const m = data?.messages.findLast(entry => entry.conversation === id)
    if (!m) return null
    return <small className="rt-rc-last">{new Date(m.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
      {' · '}{m.from === profile?.address ? t('rcMe') : name(m.from)} · {m.text}</small>
  }
  const picker = <label className="rt-rc-row"><RoleAvatar roleId={roleId} name={role.name} />
    <select aria-label={t('rcRole')} value={roleId} onChange={e => select(e.target.value)}>
      {roles.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
    </select>
  </label>
  return <div className="rt-rc" data-open={!!target}>
    <aside>
      {picker}
      <Notice>{error || action.error}</Notice>
      {!data && !error && t('loading')}
      {profile && data && <>
        <div className="rt-rc-row">
          <strong data-live={data.state === 'online'}>● {t(stateLabels[data.state])}</strong>
          <CopyButton text={profile.address} label={t('rcCopy') + ' · ' + t('rcAddress')} />
        </div>
        <input readOnly value={profile.address} aria-label={t('rcAddress')} onFocus={e => e.currentTarget.select()} />
        {data.issue && <Notice>{t(issues[data.issue])}</Notice>}
        <fieldset disabled={action.busy}>
          <BrokerForm key={JSON.stringify(data.broker)} config={data.broker} edit={edit} />
          <label><input type="checkbox" checked={profile.enabled} onChange={e => edit({
            kind: 'policy', enabled: e.target.checked, maxTurns: profile.maxTurns, daily: profile.daily,
          })} /> {t('rcActive')}</label>
          <details>
            <summary>{t('rcPolicy')} · {profile.maxTurns || t('rcManual')}</summary>
            <small>{t('rcNote')}</small>
            <label>{t('rcMax')} <select value={profile.maxTurns} onChange={e => edit({
              kind: 'policy', enabled: profile.enabled, daily: profile.daily, maxTurns: +e.target.value,
            })}>{numbers(0, 6)}</select></label>
            <label>{t('rcDaily')} <select value={profile.daily} onChange={e => edit({
              kind: 'policy', enabled: profile.enabled, daily: +e.target.value, maxTurns: profile.maxTurns,
            })}>{numbers(1, 30)}</select></label>
            <small>{t('rcLeft')} · {data.remaining} / {profile.daily}</small>
          </details>
          <small>{t('rcConnect')}</small>
          <AddContact profile={profile} edit={edit} />
          <Groups profile={profile} edit={edit} />
        </fieldset>
        <strong>{t('rcAllow')} · {profile.contacts.length}</strong>
        {profile.contacts.map(c => <div className="rt-rc-person" key={c.address}>
          <button type="button" aria-pressed={peer === c.address} onClick={() => open(c.address)}>
            <span data-live={data.online.includes(c.address)}>●</span> {c.name}
            <small>{data.online.includes(c.address) ? t('rcOnline') : t('rcOffline')}</small>
            {latest(c.address)}
          </button>
          <details>
            <summary>{c.address.slice(0, 12)}… {c.group && t('rcRooms')} {c.agent && ' · Agent'}</summary>
            <code>{c.address}</code>
            <fieldset disabled={action.busy}>
              {(['group', 'agent'] as const).map(k => <label key={k}>
                <input type="checkbox" checked={c[k]} onChange={e => edit({
                  kind: 'contact', contact: { ...c, [k]: e.target.checked },
                })} /> {t(k === 'group' ? 'rcGroup' : 'rcAgent')}
              </label>)}
              <button type="button" onClick={() => edit({ kind: 'forget', address: c.address })}>{t('rcForget')}</button>
            </fieldset>
          </details>
        </div>)}
        {!!profile.rooms.length && <strong>{t('rcRooms')}</strong>}
        {profile.rooms.map(r => <button key={r.id} type="button" aria-pressed={peer === r.id}
          onClick={() => open(r.id)}># {r.name} · {r.members.length}{latest(r.id)}</button>)}
      </>}
    </aside>
    {target && data && profile ? <section>
      <header>
        <button type="button" onClick={() => open('')}>‹ {t('rcBack')}</button>
        <strong>{role.name} → {target.name}</strong>
        <small data-live={!!online}>● {online ? t('rcOnline') : t('rcOffline')}</small>
        {group && <button type="button" onClick={() => edit({ kind: 'leave', room: group.id })}>{t('rcLeave')}</button>}
      </header>
      {group && <details key={group.id}><summary>{people.map(name).join(' · ')}</summary>
        <textarea readOnly aria-label={t('rcInvite')} onFocus={e => e.currentTarget.select()}
          value={JSON.stringify({ name: group.name, members: group.members })} />
        <CopyButton label={t('rcInvite') + ' · ' + t('rcCopy')} text={JSON.stringify({ name: group.name, members: group.members })} />
      </details>}
      <small>{t('rcHistory')}</small>
      <div className="rt-rc-log" role="log" ref={log}>
        {messages.map(m => {
          const own = m.from === profile.address
          return <article key={m.id} data-own={own}>
            <small>{own ? t('rcMe') : name(m.from)} · {new Date(m.at).toLocaleString()}
              {m.step > 0 && ' · ' + t('rcAuto') + ' ' + m.step + '/' + m.limit}
              {own && ' · ' + t('rcAck') + ' ' + m.received.length + '/' + people.length}</small>
            <p>{m.text}</p>
          </article>
        })}
      </div>
      {data.running && <small role="status">{t('rcRunning')}</small>}
      <Notice>{error || action.error}</Notice>
      <textarea aria-label={t('message')} disabled={action.busy} maxLength={2000}
        value={text} onChange={e => update({ ...drafts, [peer]: e.target.value })} />
      <div className="rt-rc-row">
        <label>{t('rcTurns')} <select value={turns} onChange={e => limit(+e.target.value)}>{numbers(0, 6)}</select></label>
        <button className="rt-rc-primary" type="button" onClick={send} disabled={!online || action.busy || !text.trim()}>{t('send')}</button>
      </div>
      <small>{online ? t('rcTurnsNote') : t('rcReady')}</small>
    </section> : <div className="rt-rc-empty"><Mark name="remoteChat" size={32} /><h2>{t('rcEmpty')}</h2><p>{t('rcConnect')}</p></div>}
  </div>
}

function numbers(start: number, end: number) {
  return Array.from({ length: end - start + 1 }, (_, i) => <option key={i} value={i + start}>{i + start}</option>)
}

function BrokerForm({ config, edit }: { config: ChatStatus['broker']; edit: Edit }) {
  const { t } = useUi()
  const [password, setPassword] = useState('')
  const [clear, reset] = useState(false)
  return <details>
    <summary>{t('rcBroker')}</summary>
    <form onSubmit={e => {
      e.preventDefault()
      const form = new FormData(e.currentTarget)
      edit({ kind: 'broker', enabled: form.has('enabled'), url: String(form.get('url')),
        username: String(form.get('user')), ...(clear ? { brokerSecret: '' } : password && { brokerSecret: password }) },
      () => { setPassword(''); reset(false) })
    }}>
      <label><input type="checkbox" name="enabled" defaultChecked={config.enabled} /> {t('rcEnable')}</label>
      <label>{t('rcUrl')}<input name="url" defaultValue={config.url} placeholder="mqtts://broker.example.org:8883" /></label>
      <label>{t('rcUser')}<input name="user" defaultValue={config.username} autoComplete="off" /></label>
      <label>{t('rcPassword')}<input type="password" disabled={clear} value={password} autoComplete="new-password"
        onChange={e => setPassword(e.target.value)} /></label>
      {config.credentialSaved && <><small>{t('rcKeep')}</small>
        <label><input type="checkbox" checked={clear} onChange={e => reset(e.target.checked)} /> {t('rcClear')}</label></>}
      <button type="submit">{t('save')}</button>
    </form>
  </details>
}

function AddContact({ profile, edit }: { profile: Profile; edit: Edit }) {
  const { t } = useUi()
  const [name, change] = useState('')
  const [peer, set] = useState('')
  return <details><summary>＋ {t('rcAdd')}</summary>
    <label>{t('name')}<input maxLength={48} value={name} onChange={e => change(e.target.value)} /></label>
    <label>{t('rcContact')}<input value={peer} onChange={e => set(e.target.value.trim())} /></label>
    <button type="button" disabled={!name.trim() || !address.safeParse(peer).success ||
      peer === profile.address || profile.contacts.some(c => c.address === peer) || profile.contacts.length >= 32}
      onClick={() => edit({ kind: 'contact', contact: { address: peer, name, group: false, agent: false } },
        () => { set(''); change('') })}>{t('add')}</button>
  </details>
}

function Groups({ profile, edit }: { profile: Profile; edit: Edit }) {
  const { t } = useUi()
  const [name, change] = useState('')
  const [chosen, select] = useState<string[]>([])
  const [code, paste] = useState('')
  const allowed = profile.contacts.filter(c => c.group)
  const members = [profile.address, ...allowed.map(c => c.address).filter(a => chosen.includes(a))]
  const invite = (() => {
    try {
      const candidate = room.parse(JSON.parse(code))
      if (candidate.members.includes(profile.address) && candidate.members.every(a =>
        a === profile.address || allowed.some(c => c.address === a))) return candidate
    } catch { return }
  })()
  return <details><summary>＋ {t('rcGroupTitle')}</summary>
    <small>{t('rcGroupHint')}</small>
    <label>{t('rcGroupName')}<input value={name} maxLength={48} onChange={e => change(e.target.value)} /></label>
    {allowed.map(c => <label key={c.address}><input type="checkbox" checked={chosen.includes(c.address)}
      onChange={e => select(e.target.checked ? [...chosen, c.address] : chosen.filter(a => a !== c.address))} /> {c.name}</label>)}
    <button type="button" disabled={!room.safeParse({ name, members }).success}
      onClick={() => edit({ kind: 'join', room: { name, members } }, () => { change(''); select([]) })}>{t('rcCreate')}</button>
    <label>{t('rcInvite')}<textarea value={code} maxLength={1400} onChange={e => paste(e.target.value)} /></label>
    {code && <small>{invite ? invite.name + ' · ' + allowed.filter(c => invite.members.includes(c.address))
      .map(c => c.name).join(', ') : t('rcInvalid')}</small>}
    <button type="button" disabled={!invite} onClick={() => invite &&
      edit({ kind: 'join', room: invite }, () => paste(''))}>{t('rcJoin')}</button>
  </details>
}
