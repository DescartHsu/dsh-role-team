import { useEffect, useRef, useState } from 'react'
import { defaultOffice, type Costume, type OfficeLook } from '../../../shared/index.js'
import type { Ui } from '../../ui.js'
import { upload, type Sheet } from './atlas.js'
import type { Member } from './OfficeView.js'

export type Draft = { look: OfficeLook; seatId: string; model?: Costume | null }
export type Customize = { settings?: OfficeLook; save?: (draft: Draft) => Promise<void> }

export function useSheets(members: Member[], draft?: Draft) {
  const [loaded, setLoaded] = useState(new Map<string, Sheet>())
  const required = members
    .map((m) => ({
      id: m.id,
      art: draft?.seatId === m.id && draft.model !== undefined ? draft.model : m.art,
    }))
    .filter((m) => m.art)
  const identity = JSON.stringify(required.map((m) => [m.id, m.art?.frames, m.art?.image]))
  useEffect(() => {
    let active = true
    const pending = new Map<string, Sheet>()
    for (const { id, art } of required) {
      if (!art) continue
      const img = new Image()
      img.onload = () => {
        if (!active) return
        pending.set(id, { source: img, frames: art.frames })
        setLoaded(new Map(pending))
      }
      img.src = art.image
    }
    setLoaded(new Map())
    return () => {
      active = false
    }
  }, [identity])
  return loaded
}

export function Design({
  t,
  member,
  draft,
  save,
  update,
  close,
  locked,
  setLocked,
}: {
  t: Ui['t']
  member: Member
  draft: Draft
  save: NonNullable<Customize['save']>
  update(d: Draft): void
  close(): void
  locked: boolean
  setLocked(v: boolean): void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [frames, setFrames] = useState(member.art?.frames ?? 1)
  const [error, setError] = useState('')
  const process = async (work: () => Promise<void>, failure: string) => {
    setLocked(true)
    setError('')
    try {
      await work()
    } catch {
      setError(failure)
    } finally {
      setLocked(false)
    }
  }
  const { look } = draft
  const choices = <K extends keyof OfficeLook>(key: K, title: string, options: Record<OfficeLook[K], string>) => (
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
        {choices('view', t('officeView'), { pixel: t('officePixel'), '3d': '3D' })}
        {choices('room', t('officeRoom'), {
          harbor: t('officeHarbor'),
          forest: t('officeForest'),
          orbit: t('officeOrbit'),
        })}
        {choices('cast', t('officeCast'), {
          people: t('officePeople'),
          cats: t('officeCats'),
          robots: t('officeRobots'),
          mix: t('officeMix'),
        })}
      </div>
      <div className="rt-bay-import">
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
        <input
          type="file"
          hidden
          accept="image/png,image/webp"
          ref={input}
          onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file)
              void process(async () => update({ ...draft, model: await upload(file, frames) }), t('officeInvalid'))
          }}
        />
        <button type="button" disabled={locked} title={t('officeHint')} onClick={() => input.current?.click()}>
          {t('officeUpload')}
        </button>
        {(draft.model === undefined ? member.custom : draft.model) && (
          <button type="button" disabled={locked} onClick={() => update({ ...draft, model: null })}>
            {t('officeRemove')}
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
              void process(async () => {
                await save(draft)
                close()
              }, t('officeFailure'))
            }
          >
            {t('save')}
          </button>
        </div>
      </div>
      {error ? <small role="alert">{error}</small> : <small>{t('officeHint')}</small>}
    </div>
  )
}
export function edit(settings: OfficeLook | undefined, seatId: string): Draft {
  const { room, cast, view } = settings ?? defaultOffice
  return { look: { room, cast, view }, seatId }
}
