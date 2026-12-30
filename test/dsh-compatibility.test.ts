import { readFileSync } from 'node:fs'
import { satisfies } from 'semver'
import { expect, it } from 'vitest'

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const range = manifest.engines.dsh

it('supports current DSH release and development channels in host and package manager checks', () => {
  const peers = Object.entries<string>(manifest.peerDependencies)
    .filter(([name]) => name.startsWith('@deepseek-ai/dsh-'))
  expect(peers.length).toBeGreaterThan(0)
  for (const [, peerRange] of peers) expect(peerRange).toBe(range)
  for (const version of ['0.4.0-rc.1', '0.4.0-rc.2', '0.4.0', '0.4.1-alpha.1', '0.4.1', '0.4.15']) {
    expect(satisfies(version, range), version).toBe(true)
  }
  for (const [name, version] of [['cordis', '4.3.1-alpha.1'], ['schemastery', '3.21.1-alpha.1']]) {
    expect(satisfies(version, manifest.peerDependencies['@deepseek-ai/' + name])).toBe(true)
  }
})

it('allows later 0.4 builds without opting in to untested DSH minor lines', () => {
  // DSH app-boot includes prereleases when checking engines.dsh.
  const accepts = (version: string) => satisfies(version, range, { includePrerelease: true })
  expect(accepts('0.4.9-alpha.1')).toBe(true)
  for (const version of ['0.3.9', '0.4.0-alpha.1', '0.5.0-alpha.1', '0.5.0', '1.0.0']) {
    expect(accepts(version), version).toBe(false)
  }
})
