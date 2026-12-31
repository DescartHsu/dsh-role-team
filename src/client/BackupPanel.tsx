import { useState, useEffect, useRef } from 'react'
import { useUi } from './ui.js'
import {
  defaults,
  type Request,
  type Reply,
  type Catalog,
  type Plan,
  type Code,
  type Schedule,
} from '../shared/backup.js'

type Tab = 'save' | 'restore' | 'schedule'
const tabs = { save: 'backupSave', restore: 'backupRestore', schedule: 'backupAuto' } as const
const metrics = {
  roles: 'backupRoles',
  teams: 'backupTeams',
  sessions: 'backupSessions',
  memories: 'backupMemories',
  knowledge: 'backupKnowledge',
  offices: 'backupOffices',
} as const
export function BackupPanel() {
  const { t, call, pick, language } = useUi()
  const locale = language === 'zh' ? 'zh-CN' : 'en-US'
  const date = (when: string | number) =>
    new Date(when).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
  const [tab, setTab] = useState<Tab>('save')
  const [scope, choose] = useState<'all' | 'team' | 'role'>('all')
  const [id, select] = useState('')
  const [catalog, set] = useState<Catalog>()
  const [schedule, plan] = useState<Schedule>(defaults)
  const [folder, setFolder] = useState('')
  const [file, setFile] = useState('')
  const [password, secret] = useState('')
  const [confirm, repeat] = useState('')
  const [identity, transfer] = useState(false)
  const [busy, waiting] = useState(false)
  const [copies, copy] = useState(false)
  const [checked, accept] = useState(false)
  const [error, fail] = useState<Code>()
  const [preview, show] = useState<Plan>()
  const [status, result] = useState<{ text: string; path?: string }>()
  const active = useRef(false)
  const first = useRef(false)
  const differs = folder.trim() !== catalog?.folder
  function reset() {
    fail(undefined)
    result(undefined)
    show(undefined)
    accept(false)
    transfer(false)
    copy(false)
  }
  function clear() {
    reset()
    secret('')
    repeat('')
  }
  async function send(cmd: Request) {
    const response = await call('backup', cmd)
    if (response.error) {
      fail(response.error)
      return
    }
    return response
  }
  async function load(dir: string, initial = false): Promise<void> {
    const data = (await send({ action: 'list', folder: dir }))?.catalog
    if (!data) return
    if (
      initial &&
      data.settings.frequency !== 'off' &&
      data.settings.folder &&
      data.settings.folder !== data.folder
    ) {
      plan(data.settings)
      set(data)
      setFolder(data.settings.folder)
      return load(data.settings.folder)
    }
    set(data)
    plan(data.settings)
    setFolder(data.folder)
    setFile((prev) => (data.files.some((x) => x.file === prev) ? prev : (data.files[0]?.file ?? '')))
  }
  async function work(run: () => Promise<void>) {
    if (active.current) return
    active.current = true
    waiting(true)
    fail(undefined)
    try {
      await run()
    } catch {
      fail('failure')
    } finally {
      active.current = false
      waiting(false)
    }
  }
  useEffect(() => {
    if (!first.current) {
      first.current = true
      void work(() => load('', true))
    }
  }, [])
  const options = scope === 'team' ? catalog?.teams : catalog?.roles
  const disabled = tab === 'schedule' && schedule.frequency === 'off'
  const needRepeat = tab !== 'restore' && !disabled
  const good = password.trim().length >= 10 && (!needRepeat || password === confirm)
  const source = { file, folder, password, copies }
  function submit() {
    void work(async () => {
      result(undefined)
      let answer: Reply | undefined
      if (tab === 'restore') {
        if (!preview) {
          answer = await send({ ...source, action: 'inspect' })
          show(answer?.preview)
          return
        }
        if (!checked || preview.conflicts.length || differs) return
        answer = await send({
          ...source,
          action: 'restore',
          hash: preview.hash,
          paths: preview.paths,
          identity,
          confirm: true,
        })
        if (!answer?.restored) return
        clear()
        result({ text: t('backupRestored'), path: answer.saved })
      } else if (tab === 'save') {
        answer = await send({ action: 'save', folder, password, scope, id: scope === 'all' ? '' : id, identity })
        if (!answer?.saved) return
        clear()
        result({ text: t('backupDone'), path: answer.saved })
      } else {
        answer = await send(
          disabled ? { action: 'pause' } : { action: 'schedule', settings: { ...schedule, folder }, password },
        )
        if (!answer) return
        clear()
        result({ text: t('backupAutoDone') })
      }
      await load(disabled ? '' : folder)
    })
  }
  const setPath = (i: number, to: string) => {
    accept(false)
    show(
      (current) =>
        current && { ...current, paths: current.paths.map((row, j) => (i === j ? { ...row, to } : row)) },
    )
  }
  const picker = (onPick: (path: string) => void | Promise<void>) =>
    pick && (
      <button
        type="button"
        title={t('backupPick')}
        onClick={() =>
          void work(async () => {
            const value = await pick()
            if (value) await onPick(value)
          })
        }
      >
        {t('browse')}
      </button>
    )
  const transferControl = (
    <div className="rt-bk-option">
      <label>
        <input
          type="checkbox"
          checked={identity}
          onChange={(e) => {
            transfer(e.target.checked)
            accept(false)
          }}
        />
        {t('backupIdentity')}
      </label>
      <small>{t('backupIdentityHelp')}</small>
    </div>
  )
  const failed = (code: Code) => t(`backupErr${code}` as const)
  const submitDisabled =
    busy ||
    !catalog ||
    (tab === 'schedule' && !disabled && (!schedule.time || schedule.keep < 1 || schedule.keep > 90)) ||
    (!disabled && !good) ||
    (tab === 'save' && scope !== 'all' && !options?.some((o) => o.id === id)) ||
    (tab === 'restore' &&
      (!file ||
        differs ||
        (!!preview && (!checked || !!preview.conflicts.length || preview.paths.some((x) => !x.to.trim())))))
  return (
    <section className="rt-bk" aria-label={t('backupCenter')}>
      <header>
        <svg
          width="21"
          height="21"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinejoin="round"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path d="M12 3 4 6v5q0 6 8 10 8-4 8-10V6z" />
          <path d="m8 12 3 3 5-6" />
        </svg>
        <h2>{t('backupCenter')}</h2>
      </header>
      <p>{t('backupSubtitle')}</p>
      <fieldset disabled={busy}>
        <div className="rt-bk-tabs">
          {(Object.keys(tabs) as Tab[]).map((k) => (
            <button
              type="button"
              key={k}
              aria-pressed={k === tab}
              onClick={() => {
                clear()
                setTab(k)
                if (catalog) plan(catalog.settings)
              }}
            >
              {t(tabs[k])}
            </button>
          ))}
        </div>
        <div className="rt-bk-row">
          <label>
            {t('backupFolder')}
            <input
              title={folder}
              value={folder}
              spellCheck={false}
              onChange={(e) => {
                reset()
                setFolder(e.target.value)
              }}
            />
          </label>
          {picker(async (path) => {
            reset()
            setFolder(path)
            await load(path)
          })}
          <button
            type="button"
            onClick={() => {
              reset()
              void work(() => load(folder))
            }}
          >
            {t(differs ? 'backupRead' : 'backupReload')}
          </button>
        </div>
        {tab === 'save' && (
          <>
            <div className="rt-bk-row">
              <label>
                {t('backupScope')}
                <select
                  value={scope}
                  onChange={(e) => {
                    reset()
                    choose(e.target.value as typeof scope)
                    select('')
                  }}
                >
                  <option value="all">{t('backupAll')}</option>
                  <option value="role">{t('backupOneRole')}</option>
                  <option value="team">{t('backupOneTeam')}</option>
                </select>
              </label>
              {scope !== 'all' && (
                <label>
                  {t(scope === 'team' ? 'backupTeams' : 'backupRoles')}
                  <select
                    value={id}
                    onChange={(e) => {
                      reset()
                      select(e.target.value)
                    }}
                  >
                    <option value="">—</option>
                    {options?.map((row) => (
                      <option value={row.id} key={row.id}>
                        {row.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
            <aside>
              <p>{t('backupContains')}</p>
              <p>{t('backupExcludes')}</p>
            </aside>
          </>
        )}
        {tab === 'restore' && (
          <>
            {differs ? (
              <small>{t('backupRead')}</small>
            ) : catalog?.files.length ? (
              <label>
                {t('backupFile')}
                <select
                  value={file}
                  onChange={(e) => {
                    clear()
                    setFile(e.target.value)
                  }}
                >
                  {catalog.files.map((f) => (
                    <option key={f.file} value={f.file}>
                      {date(f.at)} ·{' '}
                      {f.bytes < 1048576
                        ? Math.max(1, Math.round(f.bytes / 1024)) + ' KiB'
                        : (f.bytes / 1048576).toFixed(2) + ' MiB'}{' '}
                      · {f.file}
                    </option>
                  ))}
                </select>
                <small>{file}</small>
              </label>
            ) : (
              <aside>{t('backupEmpty')}</aside>
            )}
            <small>{t('backupSource')}</small>
            {file && !differs && (
              <div className="rt-bk-option">
                <label>
                  <input
                    type="checkbox"
                    checked={copies}
                    onChange={(e) => {
                      reset()
                      copy(e.target.checked)
                    }}
                  />
                  {t('backupCopies')}
                </label>
                <small>{t('backupCopiesHint')}</small>
              </div>
            )}
          </>
        )}
        {tab === 'schedule' && (
          <>
            <div className="rt-bk-row rt-bk-schedule">
              <label>
                {t('backupFrequency')}
                <select
                  value={schedule.frequency}
                  onChange={(e) => {
                    clear()
                    plan({ ...schedule, frequency: e.target.value as Schedule['frequency'] })
                  }}
                >
                  <option value="off">{t('backupOff')}</option>
                  <option value="daily">{t('backupDaily')}</option>
                  <option value="weekly">{t('backupWeekly')}</option>
                </select>
              </label>
              {schedule.frequency === 'weekly' && (
                <label>
                  {t('backupDay')}
                  <select
                    value={schedule.day}
                    onChange={(e) => plan({ ...schedule, day: Number(e.target.value) })}
                  >
                    {Array.from({ length: 7 }, (_, i) => (
                      <option value={i} key={i}>
                        {new Date(2024, 0, 7 + i).toLocaleDateString(locale, { weekday: 'long' })}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!disabled && (
                <>
                  <label>
                    {t('backupTime')}
                    <input
                      type="time"
                      value={schedule.time}
                      onChange={(e) => plan({ ...schedule, time: e.target.value })}
                    />
                  </label>
                  <label>
                    {t('backupKeep')}
                    <input
                      type="number"
                      min="1"
                      max="90"
                      value={schedule.keep || ''}
                      onChange={(e) => plan({ ...schedule, keep: Number(e.target.value) })}
                    />
                  </label>
                </>
              )}
            </div>
            <aside>{t('backupAutoHint')}</aside>
            {catalog?.last && (
              <small>
                {t('backupLast')} · {date(catalog.last)}
              </small>
            )}
            {catalog?.issue && <small role="alert">{failed(catalog.issue)}</small>}
          </>
        )}
        {!disabled && !(tab === 'restore' && (differs || !file)) && (
          <>
            <div className="rt-bk-row rt-bk-secrets">
              <label>
                {t('backupPassword')}
                <input
                  type="password"
                  autoComplete="new-password"
                  maxLength={256}
                  value={password}
                  onChange={(e) => {
                    fail(undefined)
                    show(undefined)
                    result(undefined)
                    accept(false)
                    secret(e.target.value)
                  }}
                />
              </label>
              {needRepeat && (
                <label>
                  {t('backupAgain')}
                  <input
                    type="password"
                    autoComplete="new-password"
                    maxLength={256}
                    value={confirm}
                    onChange={(e) => repeat(e.target.value)}
                  />
                </label>
              )}
            </div>
            <small>
              {needRepeat && confirm && password !== confirm ? t('backupDiff') : t('backupPasswordHint')}
            </small>
          </>
        )}
        {tab === 'save' && transferControl}
        {tab === 'restore' && preview && (
          <>
            <div className="rt-bk-summary">
              <b>
                v{preview.version} · {date(preview.created)}
              </b>
              <div>
                {(Object.keys(metrics) as (keyof typeof metrics)[]).map((k) => (
                  <span key={k}>
                    <strong>{k === 'roles' || k === 'teams' ? preview[k].length : preview[k]}</strong>
                    {t(metrics[k])}
                  </span>
                ))}
              </div>
              {!!preview.roles.length && (
                <small>
                  {t('backupRoles')} · {preview.roles.join('、')}
                </small>
              )}
              {!!preview.teams.length && (
                <small>
                  {t('backupTeams')} · {preview.teams.join('、')}
                </small>
              )}
              {!!preview.missing && (
                <small role="alert">
                  {t('backupMissing')} {preview.missing}
                </small>
              )}
            </div>
            {preview.conflicts.length > 0 ? (
              <aside role="alert">
                {t('backupConflicts')} {preview.conflicts.join('、')}
              </aside>
            ) : (
              <>
                {!!preview.paths.length && (
                  <>
                    <strong>{t('backupPaths')}</strong>
                    <small>{t('backupPathHint')}</small>
                  </>
                )}
                {preview.paths.map(({ from, to }, i) => (
                  <div key={from} className="rt-bk-row">
                    <label>
                      {from}
                      <input
                        value={to}
                        placeholder={t('backupPathPlaceholder')}
                        onChange={(e) => setPath(i, e.target.value)}
                      />
                    </label>
                    {picker((value) => setPath(i, value))}
                  </div>
                ))}
                {preview.identities > 0
                  ? transferControl
                  : preview.remote > 0 && <small>{t('backupIdentityHelp')}</small>}
                <label className="rt-bk-check">
                  <input type="checkbox" checked={checked} onChange={(e) => accept(e.target.checked)} />
                  {t('backupCheck')}
                </label>
              </>
            )}
          </>
        )}
        <div className="rt-bk-row">
          <button className="rt-bk-main" type="button" disabled={submitDisabled} onClick={submit}>
            {t(
              tab === 'restore'
                ? preview
                  ? 'backupConfirm'
                  : 'backupVerify'
                : tab === 'save'
                  ? 'backupSave'
                  : 'backupAutoSave',
            )}
          </button>
          {catalog && !differs && tab === 'save' && (
            <small>
              {t('backupInFolder')} · {catalog.files.length}
            </small>
          )}
        </div>
      </fieldset>
      {busy && <small role="status">{t('backupProgress')}</small>}
      {error && <aside role="alert">{failed(error)}</aside>}
      {status && (
        <aside role="status">
          <strong>{status.text}</strong>
          {status.path && (
            <>
              {tab === 'restore' && <p>{t('backupBefore')}</p>}
              <code>{status.path}</code>
            </>
          )}
        </aside>
      )}
    </section>
  )
}
