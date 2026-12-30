import { ActivityProvider, ActivityBadge } from './ActivityTimeline.js'
import { useRoleDirectory } from './RoleOrganizer.js'
import { useRoleDrag } from './useRoleDrag.js'
import { Mark } from '../Mark.js'
import { AvatarEditor, RoleAvatar, saveRoleAvatar, useRoleAvatar } from './RoleAvatar.js'
import { useMobileStack } from '../mobile.js'
import { PaneDivider, paneStyle, usePaneWidths } from '../PaneDivider.js'
import { useNavigation } from '../navigation.js'
import { duplicateRoleName, roleNameKey, type ModelChoice, type PermissionPresetId } from '../../shared/index.js'
import { Fragment, useContext, useEffect, useRef, useState } from 'react'
import type { Diagnostic } from '../../shared/index.js'
import { Button, IconChevronLeftOutlineRegular, IconChevronRightOutlineRegular, IconCloseOutlineRegular, IconPlusOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives'
import { MoreMenu, Modal, Notice, useAction, useLoad, useUi, type Training } from '../ui.js'
import type { CoachReturn } from '../coach-roundtrip.js'
import type { RoleChoice } from '../team-setup/TeamSetup.js'
import { Documents, leaveProfile, type ProfileGuard } from './DocumentEditor.js'
import { RoleDefaultsFields, useRoleDefaultCatalogs } from './RoleDefaults.js'
import { TrainingDetail } from './Training.js'
import { useReadReceipt } from '../workbench/activity.js'
import { ActivityLabel } from '../workbench/ActivityLabel.js'
import { SessionCache } from '../workbench/session-cache.js'
export type LibraryRole = RoleChoice & { error?: Diagnostic | null; empty?: boolean; trainingSessionIds?: string[]; latestTraining?: Training }
export function RoleLibrary({
  roles: catalog, mobile = false,
  changed,
  coachReturn,
  onReturnToTeam,
  onClearReturn,
}: {
  mobile?: boolean
  roles: LibraryRole[]
  changed: () => void
  coachReturn?: CoachReturn
  onReturnToTeam?: (ret: CoachReturn) => void
  onClearReturn?: () => void
}) {
  const { t, call } = useUi(),
    [role, setRole] = useNavigation('role'),
    [avatarFailure, setAvatarFailure] = useState<string>(),
    [created, setCreated] = useState<LibraryRole>(),
    [modal, setModal] = useState(''),
    [deleting, setDeleting] = useState<LibraryRole>(),
    [deleted, setDeleted] = useState<string[]>([]),
    roles = (
      created && !catalog.some((r) => r.id === created.id) ? [...catalog, created] : catalog
    ).filter((r) => !deleted.includes(r.id)),
    active = roles.find((r) => r.id === role) ?? roles[0],
    id = active?.id
  const sessions = useContext(SessionCache)
  const recoveredAvatar = useRoleAvatar(avatarFailure)
  useEffect(() => { if (recoveredAvatar) setAvatarFailure(undefined) }, [recoveredAvatar])
  const guard = useRef<ProfileGuard['current']>(null)
  const directory = useRoleDirectory(roles)
  const [filter, setFilter] = useState('')
  const query = roles.length >= 6 ? filter.trim().toLocaleLowerCase() : ''
  const sections = !query ? directory.sections : directory.sections.map(s => ({
    ...s, roles: s.roles.filter(id => directory.byId.get(id)?.name.toLocaleLowerCase().includes(query)
      || s.name.toLocaleLowerCase().includes(query)),
  })).filter(s => s.roles.length)
  const [folded, setFolded] = useState<string[]>([])
  const grouped = directory.sections.length > 1
  const { listScreen, setScreen } = useMobileStack(mobile, 'role', !!id)
  const drag = useRoleDrag(!query && (!mobile || listScreen) ? directory.move : undefined)
  useEffect(() => {
    if (mobile && !id && !listScreen) setScreen('list')
  }, [mobile, id, listScreen])
  const listSize = usePaneWidths('roles.list')
  const nameTaken = (name: string, except?: string) =>
    roles.some((r) => r.id !== except && roleNameKey(r.name) === roleNameKey(name))
  useEffect(() => {
    if (created && catalog.some((r) => r.id === created.id)) setCreated(undefined)
  }, [catalog, created])
  return (
    <ActivityProvider><section className="rt-library">
      <div className="rt-library-grid">
        {(!mobile || listScreen) && <aside style={paneStyle(listSize.widths.list)} className="rt-rolelist rt-list"
          aria-label={t('rolesList')} aria-busy={directory.busy} data-dragging={!!drag.dragging || undefined} {...drag.handlers}>
          <header>
            <h3>{t('rolesList')}</h3>
            <button className="rt-organize-trigger" title={t('organizeRoles') + ' · ' + t('roleDragHint')} aria-label={t('organizeRoles')}
              onClick={() => directory.open('')}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M2 4h7M2 8h5M2 12h4M12 3v10m-2.5-2.5L12 13l2.5-2.5" />
              </svg>
              {mobile && t('organizeRoles')}
            </button>
            <button
              className="rt-icon"
              aria-label={t('newRole')}
              title={t('newRole')}
              onClick={() => setModal('create')}
            >
              <IconPlusOutlineRegular size={16} />{mobile && t('newRole')}
            </button>
          </header>
          {roles.length >= 6 && <label className="rt-role-filter">
            <Mark name="search" /><input type="search" value={filter} aria-label={t('findRole')}
              placeholder={t('findRole')} onChange={e => setFilter(e.target.value)} />
          </label>}
          {query && !sections.length && <small>{t('noRoleFound')}</small>}
          <Notice>{directory.error}</Notice>
          <div ref={drag.badge} className="rt-role-drag" hidden={!drag.dragging} aria-hidden="true">
            {directory.byId.get(drag.dragging)?.name}
          </div>
          {sections.map(section => <Fragment key={section.id}>
            {grouped && (section.id || section.roles.length > 0 || drag.dragging) && (
              <button className="rt-role-group" data-rt-group={section.id} aria-expanded={!!query || !folded.includes(section.id)}
                disabled={!!query}
                title={section.name} onClick={() => setFolded(previous => previous.includes(section.id)
                  ? previous.filter(key => key !== section.id) : [...previous, section.id])}>
                <IconChevronRightOutlineRegular size={13} />
                <span>{section.name}</span><small>{section.roles.length}</small>
              </button>
            )}
            {(query || !grouped || !folded.includes(section.id)) && section.roles.map(roleId => {
              const r = directory.byId.get(roleId)!
              return (
                <div key={r.id} className="rt-list-row" data-rt-group={section.id} data-drag={r.id === drag.dragging || undefined}>
                  <button
                    title={r.name}
                    data-rt-role={r.id}
                    aria-description={t('roleDragHint')}
                    onDragStart={e => e.preventDefault()}
                    aria-current={id === r.id ? 'page' : undefined}
                    onClick={() => {
                      if (id === r.id && mobile) setScreen('role')
                      if (id !== r.id)
                        leaveProfile(guard, {
                          kind: 'switch',
                          proceed: () => {
                            onClearReturn?.()
                            setRole(r.id)
                            if (mobile) setScreen('role')
                          },
                        })
                    }}
                  >
                    <RoleAvatar roleId={r.id} name={r.name} />
                    <ActivityLabel title={r.name} ids={r.trainingSessionIds ?? []} />
                    <ActivityBadge roleId={r.id} />
                    {mobile && <IconChevronRightOutlineRegular size={16} />}
                  </button>
                  <MoreMenu name={r.name} actions={{ organizeRoles: () => directory.open(r.id), deleteRole: () => setDeleting(r) }} />
                </div>
              )
            })}
          </Fragment>)}
          {listScreen && !roles.length && <p>{t('emptyRoleHint')}</p>}
        </aside>}
        {!mobile && <PaneDivider label={t('rolesList')} kind="list" pane="list" resize={listSize.resize} />}
        {!listScreen && (id ? (
          <RoleDetail
            key={id} mobile={mobile} back={() => setScreen('list')}
            id={id}
            active={active}
            avatarFailure={avatarFailure === id}
            guard={guard}
            nameTaken={(name) => nameTaken(name, id)}
            changed={changed}
            coachReturn={coachReturn?.roleId === id ? coachReturn : undefined}
            onReturnToTeam={onReturnToTeam}
            onClearReturn={onClearReturn}
          />
        ) : (
          <div className="rt-empty">
            <Mark name="library" size={32} />
            <h2>{t('emptyRoles')}</h2>
            <p>{t('emptyRoleHint')}</p>
            <button className="rt-primary" onClick={() => setModal('create')}>{t('firstRole')}</button>
          </div>
        ))}
      </div>
      {directory.editor}
      {deleting && (
        <DeleteRole
          role={deleting}
          close={() => setDeleting(undefined)}
          done={() => {
            sessions?.forget('role/' + deleting.id)
            setDeleted((previous) => [...previous, deleting.id])
            if (deleting.id === id) {
              setRole(roles.find((r) => r.id !== deleting.id)?.id ?? '')
            }
            onClearReturn?.()
            setDeleting(undefined)
            changed()
          }}
        />
      )}
      {modal === 'create' && (
        <CreateRole
          close={() => setModal('')}
          nameTaken={nameTaken}
          save={async (name, summary, defaults) => {
            const result = await call('createRole', {
              name,
              summary,
              ...(defaults.defaultModel ? { defaultModel: defaults.defaultModel } : {}),
              ...(defaults.defaultPermission ? { defaultPermission: defaults.defaultPermission } : {}),
              ...(defaults.defaultWorkspaceCwd ? { defaultWorkspaceCwd: defaults.defaultWorkspaceCwd } : {}),
            })
            if (!result.ok) {
              if (result.code === 'conflict') throw new Error(t('conflict'))
              throw new Error(result.error.message === duplicateRoleName ? t('duplicateRole') : result.error.message)
            }
            const id = result.status.roleId
            // Creation has committed. A failed upload must not invite duplicate role creation.
            setAvatarFailure(undefined)
            if (defaults.avatar) {
              try { await saveRoleAvatar(call, id, defaults.avatar) }
              catch { setAvatarFailure(id) }
            }
            setCreated({ id, name, revision: result.status.publishedRevision, empty: true })
            onClearReturn?.()
            setRole(id)
            if (mobile) setScreen('role')
            changed()
            setModal('')
          }}
        />
      )}
    </section></ActivityProvider>
  )
}
function RoleDetail({
  id, mobile, back,
  active, avatarFailure,
  guard,
  nameTaken,
  changed,
  coachReturn,
  onReturnToTeam,
  onClearReturn,
}: {
  id: string
  mobile: boolean
  back(): void
  nameTaken: (name: string) => boolean
  guard: ProfileGuard
  active?: LibraryRole
  avatarFailure: boolean
  changed: () => void
  coachReturn?: CoachReturn
  onReturnToTeam?: (ret: CoachReturn) => void
  onClearReturn?: () => void
}) {
  const { t, call } = useUi()
  const sessions = useContext(SessionCache)
  // RoleDetail is keyed by role. Reopening always starts in the conversation.
  const [desktopView, setView] = useState<'chatOnly' | 'splitView' | 'settingsOnly'>('chatOnly')
  const [profile, setProfile] = useState(false)
  const view = mobile ? (profile ? 'settingsOnly' : 'chatOnly') : desktopView
  const profileSize = usePaneWidths('roles.settings')
  const training = useLoad(id, () => call('openTraining', { roleId: id }), 2400)
  const listed = active?.latestTraining
  const displayed = training.data ?? (!training.error && listed && sessions?.isReady('role/' + id, listed.sessionId) ? listed : undefined)
  const sessionId = displayed?.sessionId
  const knownSessions = active?.trainingSessionIds
  useReadReceipt([sessionId, ...(knownSessions ?? [])])
  const observed = useRef(new Set<string>())
  useEffect(() => {
    // Opening the detail can create the role's first training session.
    if (!sessionId || !knownSessions || observed.current.has(sessionId)) return
    observed.current.add(sessionId)
    if (!knownSessions.includes(sessionId)) changed()
  }, [sessionId, knownSessions, changed])
  const start = useAction()
  const [replacing, setReplacing] = useState<string>()
  const chatActions = (
    <div className="rt-chat-actions">
      {!mobile && active && <RoleAvatar roleId={id} name={active.name} />}
      <Button
        size="sm"
        variant="outline"
        icon={<IconPlusOutlineRegular size={14} />}
        disabled={start.busy || !training.data?.trainingId}
        onClick={() => {
          start.clear()
          setReplacing(training.data?.trainingId)
        }}
      >
        {t('newTraining')}
      </Button>
      {!mobile && view === 'chatOnly' && <Button size="sm" variant="outline" onClick={() => setView('splitView')}>{t('card')}</Button>}
    </div>
  )
  const updatedRevision =
    coachReturn && active?.revision != null && active.revision > (coachReturn.baseRevision ?? 0)
      ? active.revision
      : null
  return (
    <div className="rt-detail">
      {mobile && <header className="rt-mobile-nav">
        <button className="rt-icon" aria-label={t('rolesList')}
          onClick={() => leaveProfile(guard, { kind: 'switch', proceed: back })}>←</button>
        {active && <RoleAvatar roleId={id} name={active.name} />}
        <strong>{active?.name}</strong>
        <button aria-pressed={profile} onClick={() => leaveProfile(guard, {
          kind: 'switch', proceed: () => setProfile(!profile),
        })}>{t(profile ? 'training' : 'card')}</button>
      </header>}
      {coachReturn && onReturnToTeam && (
        <div className="rt-coach-return">
          <button
            type="button"
            className="rt-coach-return-back"
            onClick={() => leaveProfile(guard, { kind: 'switch', proceed: () => onReturnToTeam(coachReturn) })}
          >
            <IconChevronLeftOutlineRegular size={16} aria-hidden="true" />
            <span>{t('coachReturnTeam').replace('{title}', () => coachReturn.runTitle)}</span>
          </button>
          {coachReturn.draftUnavailable && <small role="status">{t('draftUnavailable')}</small>}
          {updatedRevision !== null && (
            <small className="rt-coach-updated">
              {t('coachUpdatedHint').replace('{n}', () => String(updatedRevision))}
            </small>
          )}
          <button
            type="button"
            className="rt-icon rt-coach-return-dismiss"
            aria-label={t('coachDismissReturn')}
            title={t('coachDismissReturn')}
            onClick={() => onClearReturn?.()}
          >
            <IconCloseOutlineRegular size={16} />
          </button>
        </div>
      )}
      {replacing && (
        <Modal title={t('newTraining')} close={() => setReplacing(undefined)} locked={start.busy}>
          <p>{t('freshChatHint')}</p>
          <Notice>{start.error}</Notice>
          <footer>
            <Button variant="outline" data-modal-autofocus disabled={start.busy} onClick={() => setReplacing(undefined)}>
              {t('cancel')}
            </Button>
            <Button
              disabled={start.busy || replacing !== training.data?.trainingId}
              onClick={() => start.run(async () => {
                const fresh = await call('createTraining', {
                  roleId: id,
                  mode: active?.revision == null && active ? 'create' : 'coach',
                  expectedTrainingId: replacing,
                })
                if (sessionId && sessionId !== fresh.sessionId) sessions?.forget('role/' + id, sessionId)
                observed.current.add(fresh.sessionId)
                changed()
                training.refresh()
                setReplacing(undefined)
              })}
            >
              {t('confirm')}
            </Button>
          </footer>
        </Modal>
      )}
      {avatarFailure && <Notice>{t('avatarCreateFailed')}</Notice>}
      {active?.error && (
        <Notice>
          {active.error.file} · {t('line')} {active.error.line} · {active.error.message}
        </Notice>
      )}
      <div className="rt-split" data-view={view} style={paneStyle(profileSize.widths.settings)}>
        <section className="rt-training">
          <Notice>{training.error}</Notice>
          {training.error && <button onClick={training.refresh}>{t('retry')}</button>}
          {displayed?.trainingId ? (
            <TrainingDetail
              key={displayed.trainingId}
              toolbarActions={chatActions}
              chatHint={active?.empty ? t('firstTopic') : undefined}
              row={displayed}
              refresh={training.refresh}
              changed={changed}
            />
          ) : chatActions}
        </section>
        {view === 'splitView' && (
          <PaneDivider label={t('card')} kind="profile" pane="settings" resize={profileSize.resize} />
        )}
        <Documents
          guard={guard}
          roleId={id}
          revision={active?.revision ?? null}
          changed={changed}
          nameTaken={nameTaken}
          fullscreen={view === 'settingsOnly'}
          toggleSize={mobile ? undefined : () => setView(view === 'settingsOnly' ? 'splitView' : 'settingsOnly')}
          collapse={mobile ? undefined : () => setView('chatOnly')}
        />
      </div>
    </div>
  )
}
function DeleteRole({ role, close, done }: { role: LibraryRole; close: () => void; done: () => void }) {
  const { t, call } = useUi()
  const file = useLoad(role.id, () => call('readDocument', { roleId: role.id }))
  const action = useAction()
  return (
    <Modal title={t('deleteRole')} close={close} locked={action.busy}>
      <p>
        <strong>{role.name}</strong> · {role.id}
      </p>
      <p>{t('deleteRoleHint')}</p>
      <Notice>{file.error || action.error}</Notice>
      <footer>
        <button data-modal-autofocus disabled={action.busy} onClick={close}>
          {t('cancel')}
        </button>
        <button
          className="rt-destructive"
          disabled={action.busy || file.data === undefined}
          onClick={() =>
            action.run(async () => {
              const result = await call('deleteRole', {
                roleId: role.id,
                expectedHash: file.data?.hash ?? null,
              })
              if (!result.ok) {
                file.refresh()
                throw new Error(
                  result.code === 'conflict' ? t('roleDeleteConflict') : result.error.message,
                )
              }
              done()
            })
          }
        >
          {t('deleteRole')}
        </button>
      </footer>
    </Modal>
  )
}
function CreateRole({
  close,
  save,
  nameTaken,
}: {
  close: () => void
  save: (
    name: string,
    summary: string,
    defaults: { defaultModel?: ModelChoice; defaultPermission?: PermissionPresetId; defaultWorkspaceCwd?: string; avatar: string | null },
  ) => Promise<void>
  nameTaken: (name: string) => boolean
}) {
  const { t } = useUi(), action = useAction()
  const { entries, availablePermissions, initialModel, initialPermission } = useRoleDefaultCatalogs()
  const [name, setName] = useState(''), [summary, setSummary] = useState('')
  const [defaultModel, setDefaultModel] = useState<ModelChoice | undefined>()
  const [defaultPermission, setDefaultPermission] = useState<PermissionPresetId | undefined>()
  const [avatar, setAvatar] = useState<string | null>(null)
  const [uploading, setUploading] = useState(false)
  const [workspace, setWorkspace] = useState('')
  const effectiveModel = defaultModel ?? initialModel
  const effectivePermission = defaultPermission ?? initialPermission
  const duplicate = nameTaken(name)
  return (
    <Modal title={t('newRole')} close={close} locked={action.busy}>
      <form
        onSubmit={(event) => {
          event.preventDefault()
          if (!uploading && !duplicate && name.trim())
            void action.run(() =>
              save(name.trim(), summary.trim(), {
                defaultModel: effectiveModel,
                defaultPermission: effectivePermission,
                defaultWorkspaceCwd: workspace.trim(), avatar,
              }),
            )
        }}
      >
        <AvatarEditor name={name} draft={avatar} setDraft={setAvatar} busy={action.busy} onBusy={setUploading} />
        <label>
          {t('name')}
          <input
            data-modal-autofocus
            disabled={action.busy}
            required
            maxLength={160}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <label>
          {t('duty')}
          <input disabled={action.busy} maxLength={160} value={summary} onChange={(e) => setSummary(e.target.value)} />
        </label>
        <RoleDefaultsFields
          entries={entries}
          availablePermissions={availablePermissions}
          model={effectiveModel}
          permission={effectivePermission}
          disabled={action.busy}
          onModelChange={setDefaultModel}
          onPermissionChange={setDefaultPermission}
          workspace={workspace}
          onWorkspaceChange={setWorkspace}
        />
        <Notice>{duplicate ? t('duplicateRole') : action.error}</Notice>
        <footer>
          <button className="rt-primary" disabled={action.busy || uploading || !name.trim() || duplicate}>
            {t('create')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
