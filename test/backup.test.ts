import { describe, expect, it } from 'vitest'
import { request, defaults } from '../src/shared/backup.js'
import { seal, unseal } from '../src/host/backup/codec.js'
import { slot } from '../src/host/backup/index.js'

describe('Portable role backups', () => {
  it('authenticates the entire encrypted envelope and uses fresh randomness per copy', async () => {
    const plain = JSON.stringify({ note: 'only for the recipient' })
    const password = 'synthetic test phrase'
    const data = await seal(plain, password)
    expect(data.equals(await seal(plain, password))).toBe(false)
    expect(data.includes('only for the recipient')).toBe(false)
    expect(await unseal(data, password)).toEqual(JSON.parse(plain))
    for (const index of [0, 9, 29, 38, data.length - 1]) {
      const bad = Buffer.from(data)
      bad[index] ^= 1
      await expect(unseal(bad, password)).rejects.toThrow()
    }
    await expect(unseal(data.subarray(0, 43), password)).rejects.toThrow()
  })
  it('allows only archive basenames and requires confirmation and a preview hash', () => {
    const valid = { action: 'inspect', folder: '', file: 'RoleTeam-demo.rtbackup', password: 'example test pass' }
    expect(request.safeParse(valid).success).toBe(true)
    for (const file of [
      '../x.rtbackup',
      '..\\x.rtbackup',
      '/outside.rtbackup',
      'a.rtbackup:content',
      'roles.db',
      'name\0.rtbackup',
    ]) {
      expect(request.safeParse({ ...valid, file }).success).toBe(false)
    }
    expect(request.safeParse({ ...valid, password: '          ' }).success).toBe(false)
    expect(request.safeParse({ ...valid, action: 'restore' }).success).toBe(false)
  })
  it('selects the latest due local calendar slot, including a missed weekly backup', () => {
    const now = new Date(2027, 0, 4, 6, 15)
    const weekly = { ...defaults, frequency: 'weekly' as const, time: '08:00', day: 1 }
    expect(slot(weekly, now)).toBe(new Date(2026, 11, 28, 8).toISOString())
    expect(slot({ ...weekly, frequency: 'daily' }, now)).toBe(new Date(2027, 0, 3, 8).toISOString())
    expect(slot(weekly, new Date(2027, 0, 4, 8))).toBe(new Date(2027, 0, 4, 8).toISOString())
  })
})
