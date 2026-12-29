import { expect, it } from 'vitest'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { detect } from '../scripts/check-release.mjs'

it('recognizes private paths, contacts, local names and credentials without exposing them', () => {
  for (const sample of [
    ['D:', 'Users', 'sample-account', 'notes'].join('\\'),
    ['192', '168', '20', '4'].join('.'),
    'npm_' + 'a'.repeat(36), 'ghp_' + 'b'.repeat(36), 'Bearer ' + 'c'.repeat(26),
    'name' + '@' + 'sample.org', 'unlisted-project',
  ]) expect(detect(sample, ['unlisted-project'])).toBeTruthy()
  expect(detect('https://example.org/public role@example.test')).toBeUndefined()
})

it('checks staged bytes, release notes and actual tarballs without printing matched content', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'release-check-'))
  const script = resolve('scripts/check-release.mjs')
  const token = 'ghp_' + 'd'.repeat(36)
  const run = (...args) => {
    const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' })
    expect(result.stdout + result.stderr).not.toContain(token)
    return result.status
  }
  try {
    execFileSync('git', ['init', '-q'], { cwd })
    writeFileSync(join(cwd, 'example.md'), token)
    execFileSync('git', ['add', 'example.md'], { cwd })
    writeFileSync(join(cwd, 'example.md'), 'Public fixture')
    expect(run()).toBe(0)
    expect(run('--staged')).toBe(1)
    const notes = join(cwd, '.git', 'notes.md')
    writeFileSync(notes, token)
    expect(run('--notes', notes)).toBe(1)
    const stage = join(cwd, '.git', 'package')
    mkdirSync(stage)
    const archive = join(cwd, 'output.tgz')
    for (const value of [token, 'Public fixture']) {
      writeFileSync(join(stage, 'package.json'), JSON.stringify({ description: value }))
      execFileSync('tar', ['-czf', archive, 'package/package.json'], { cwd: join(cwd, '.git') })
      expect(run('--archive', archive)).toBe(value === token ? 1 : 0)
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
})
