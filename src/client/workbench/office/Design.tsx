import { useEffect, useRef, useState } from 'react'
import { defaultOffice, type OfficeFigure, type Costume, type OfficeLook } from '../../../shared/index.js'
import type { Ui } from '../../ui.js'
import { upload, type Sheet } from './atlas.js'
import type { Member } from './OfficeView.js'

import { preset } from './preset.js'
import { styleSeed } from './sprites.js'
import { fromFile, ModelUploadError, type MeshFile } from './assets.js'
export type Draft = {
  mesh?: MeshFile | null
  figure?: OfficeFigure | null
  look: OfficeLook
  seatId: string
  model?: Costume | null
}
export type Customize = {
  settings?: OfficeLook
  save?: (draft: Draft, progress: (percent: number) => void) => Promise<void>
}

export function useSheets(members: Member[], draft: Draft | undefined, retry: number) {
  const [loaded, setLoaded] = useState(new Map<string, Sheet>())
  const [failed, setFailed] = useState<string[]>([])
  const required = members
    .map((m) => ({
      id: m.id,
      art: draft?.seatId === m.id && draft.model !== undefined ? draft.model : m.art,
    }))
    .filter((m) => m.art)
  const identity = JSON.stringify(required.map((m) => [m.id, m.art?.frames, m.art?.image]))
  useEffect(() => {
    let active = true
    setFailed([])
    const pending = new Map<string, Sheet>()
    for (const { id, art } of required) {
      if (!art) continue
      const img = new Image()
      img.onload = () => {
        if (!active) return
        pending.set(id, { source: img, frames: art.frames })
        setLoaded(new Map(pending))
      }
      img.onerror = () => {
        if (active) setFailed((ids) => [...ids, id])
      }
      img.src = art.image
    }
    setLoaded(new Map())
    return () => {
      active = false
    }
  }, [identity, retry])
  return { sheets: loaded, failed }
}

export function Design({
  t,
  member,
  renderFailed,
  draft,
  save,
  update,
  close,
  locked,
  setLocked,
}: {
  t: Ui['t']
  member: Member
  renderFailed: boolean
  draft: Draft
  save: NonNullable<Customize['save']>
  update(d: Draft): void
  close(): void
  locked: boolean
  setLocked(v: boolean): void
}) {
  const input = useRef<HTMLInputElement>(null)
  const modelInput = useRef<HTMLInputElement>(null)
  const file = draft.mesh === undefined ? member.mesh : draft.mesh
  const imported = draft.mesh === undefined ? member.hasMesh || member.mesh : !!draft.mesh
  const [frames, setFrames] = useState(member.art?.frames ?? 1)
  const [error, setError] = useState('')
  const [progress, setProgress] = useState<number>()
  const process = async (work: () => Promise<void>, failure: string) => {
    setLocked(true)
    setError('')
    try {
      await work()
    } catch (e) {
      setError(e instanceof ModelUploadError ? t('officeMeshTransferFailed') : failure)
    } finally {
      setProgress(undefined)
      setLocked(false)
    }
  }
  const { look } = draft
  const custom = draft.figure === undefined ? member.figure : draft.figure
  const doll = custom ?? preset(styleSeed(member.id), look.cast)
  function adjust(diff: Partial<OfficeFigure>) {
    update({ ...draft, figure: { ...doll, ...diff } })
  }
  const choices = <K extends keyof OfficeLook>(
    key: K,
    title: string,
    options: Record<OfficeLook[K], string>,
  ) => (
    <div role="group" aria-label={title}>
      <span>{title}</span>
      {(Object.keys(options) as OfficeLook[K][]).map((value) => (
        <button
          type="button"
          key={value}
          disabled={locked}
          aria-pressed={look[key] === value}
          onClick={() => update({ ...draft, look: { ...look, [key]: value } })}
        >
          {options[value]}
        </button>
      ))}
    </div>
  )
  return (
    <div className="rt-bay-design" aria-label={t('officeDesign')}>
      <div className="rt-bay-presets">
        {choices('view', t('officeView'), { '3d': '3D', pixel: t('officePixel') })}
        {choices('room', t('officeRoom'), {
          harbor: t('officeHarbor'),
          forest: t('officeForest'),
          orbit: t('officeOrbit'),
        })}
        {choices('cast', t('officeCast'), {
          people: t(look.view === '3d' ? 'officeAnime' : 'officePeople'),
          cats: t('officeCats'),
          robots: t('officeRobots'),
          mix: t('officeMix'),
        })}
      </div>
      {look.view === '3d' && (
        <div className="rt-studio-figure">
          <input
            hidden
            type="file"
            ref={modelInput}
            accept=".glb,model/gltf-binary"
            onChange={(e) => {
              const value = e.currentTarget.files?.[0]
              e.currentTarget.value = ''
              if (value)
                void process(
                  async () => update({ ...draft, mesh: await fromFile(value) }),
                  t('officeMeshInvalid'),
                )
            }}
          />
          <button
            type="button"
            title={t('officeMeshHint')}
            disabled={locked}
            onClick={() => modelInput.current?.click()}
          >
            {t(imported ? 'officeMeshReplace' : 'officeMeshUpload')}
          </button>
          {imported && (
            <button type="button" disabled={locked} onClick={() => update({ ...draft, mesh: null })}>
              {t('officeMeshRemove')}
            </button>
          )}
          {renderFailed ? (
            <small>{t('officeMeshError')}</small>
          ) : file ? (
            <small>
              {t('officeMeshLoaded')} · {file.clips.includes('idle') ? 'Idle' : t('officeMeshStill')} ·{' '}
              {file.clips.includes('walk') ? 'Walk' : t('officeMeshStep')} ·{' '}
              {file.clips.includes('sit') ? 'Sit' : t('officeMeshStand')}
              {file.clips
                .filter((c) => c !== 'idle' && c !== 'walk' && c !== 'sit')
                .map((c) => (
                  <span key={c}> · {c[0].toUpperCase() + c.slice(1)}</span>
                ))}
            </small>
          ) : (
            <small>{t('officeMeshHint')}</small>
          )}
          {locked && (
            <small role="status">
              {progress === undefined
                ? t('officeMeshBusy')
                : progress === 100
                  ? t('officeMeshSaving')
                  : t('officeMeshTransfer') + ' ' + progress + '%'}
            </small>
          )}
        </div>
      )}
      {look.view === '3d' && !imported && (
        <div className="rt-studio-figure">
          <strong title={member.name}>{member.name}</strong>
          <select
            aria-label={t('officeFigure')}
            value={custom ? doll.kind : 'team'}
            disabled={locked}
            onChange={(e) => {
              const kind = e.currentTarget.value
              update({
                ...draft,
                figure: kind === 'team' ? null : preset(styleSeed(member.id), kind as OfficeFigure['kind']),
              })
            }}
          >
            <option value="team">{t('officeInherit')}</option>
            <option value="people">{t('officeAnime')}</option>
            <option value="cats">{t('officeCats')}</option>
            <option value="robots">{t('officeRobots')}</option>
          </select>
          {doll.kind === 'people' && (
            <>
              <select
                aria-label={t('officeHair')}
                value={doll.hair}
                disabled={locked}
                onChange={(e) => adjust({ hair: e.currentTarget.value as OfficeFigure['hair'] })}
              >
                <option value="short">{t('officeShort')}</option>
                <option value="bob">{t('officeBob')}</option>
                <option value="buns">{t('officeBuns')}</option>
                <option value="tail">{t('officeTail')}</option>
              </select>
              <select
                aria-label={t('officeAccessory')}
                value={doll.accessory}
                disabled={locked}
                onChange={(e) => adjust({ accessory: e.currentTarget.value as OfficeFigure['accessory'] })}
              >
                <option value="none">{t('officeNoAccessory')}</option>
                <option value="headset">{t('officeHeadset')}</option>
                <option value="glasses">{t('officeGlasses')}</option>
                <option value="flower">{t('officeFlower')}</option>
              </select>
            </>
          )}
          {(
            [
              ['hairColor', 'officeHairColor'],
              ['eyes', 'officeEyes'],
              ['outfit', 'officeOutfit'],
              ['skin', 'officeSkin'],
            ] as const
          ).map(
            ([field, label]) =>
              (doll.kind === 'people' || field === 'outfit' || field === 'skin') && (
                <label key={field}>
                  <input
                    disabled={locked}
                    type="color"
                    value={doll[field]}
                    onChange={(e) => adjust({ [field]: e.currentTarget.value })}
                  />
                  {t(label)}
                </label>
              ),
          )}
        </div>
      )}
      <div className="rt-bay-import">
        {look.view === 'pixel' && (
          <>
            <strong title={member.name}>{member.name}</strong>
            <select
              disabled={locked}
              value={frames}
              aria-label={t('officeFrames')}
              onChange={(e) => setFrames(Number(e.currentTarget.value))}
            >
              {Array.from({ length: 8 }, (_, i) => (
                <option value={i + 1} key={i}>
                  {t('officeFrames')} × {i + 1}
                </option>
              ))}
            </select>
          </>
        )}
        <input
          type="file"
          hidden
          accept="image/png,image/webp"
          ref={input}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file)
              void process(
                async () => update({ ...draft, model: await upload(file, look.view === '3d' ? 1 : frames) }),
                t('officeInvalid'),
              )
          }}
        />
        <button
          type="button"
          disabled={locked}
          title={t(look.view === '3d' ? 'officePortraitHint' : 'officeHint')}
          onClick={() => input.current?.click()}
        >
          {t(look.view === '3d' ? 'officePortrait' : 'officeUpload')}
        </button>
        {(draft.model === undefined ? member.custom : draft.model) && (
          <button type="button" disabled={locked} onClick={() => update({ ...draft, model: null })}>
            {t(look.view === '3d' ? 'officeClearPortrait' : 'officeRemove')}
          </button>
        )}
        <div className="rt-bay-tools">
          <button type="button" disabled={locked} onClick={close}>
            {t('cancel')}
          </button>
          <button
            type="button"
            className="rt-bay-open"
            disabled={locked}
            onClick={() =>
              void process(
                async () => {
                  await save(draft, setProgress)
                  close()
                },
                t(draft.mesh ? 'officeMeshSaveFailed' : 'officeFailure'),
              )
            }
          >
            {t('save')}
          </button>
        </div>
      </div>
      {error ? (
        <small role="alert">{error}</small>
      ) : (
        <small>
          {t(look.view === '3d' ? (imported ? 'officeMeshPortrait' : 'officePortraitHint') : 'officeHint')}
        </small>
      )}
    </div>
  )
}
export function edit(settings: OfficeLook | undefined, seatId: string): Draft {
  const { room, cast, view } = settings ?? defaultOffice
  return { look: { room, cast, view }, seatId }
}
