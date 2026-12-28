import { expect, it } from 'vitest'
import { assess, publicTopics } from '../src/host/training/study-research.js'

it('filters paths, contact data and likely secrets before issuing automatic queries', () => {
  expect(publicTopics(JSON.stringify({ topics: [
    'Habasit 输送带 产品手册', 'D:\\资料\\项目', 'private@example.test', '手机号 13812345678',
    '密钥 abcdefg', 'https://example.test', 'Habasit 输送带 产品手册', 'food safety standards',
  ] }))).toEqual(['Habasit 输送带 产品手册', 'food safety standards'])
})

const topic = 'manual'
const old = { topic, fact: 'Old fact', at: 100, sources: [{ url: 'https://manual.test', quote: 'Old evidence' }] }
const sources = [
  { url: 'https://manufacturer.test/manual', excerpt: 'New specifications A' },
  { url: 'https://docs.manufacturer.test/', excerpt: 'New specifications B' },
]
const evidence = sources.map((s, index) => ({ index, quote: s.excerpt }))
const correction = { decision: 'correct', fact: 'New fact', evidence }
it('refuses invented citations and unsupported corrections, and quarantines disputed findings', () => {
  for (const item of [{ index: 0, quote: 'made up citation' }, { index: 12, quote: sources[0].excerpt }]) {
    expect(assess(topic, old, sources, JSON.stringify({ ...correction, evidence: [item] }))).toEqual({ outcome: 'uncertain' })
  }
  for (const data of [correction, { ...correction, evidence: [evidence[0]] }, { decision: 'conflict', fact: '', evidence: [] }]) {
    expect(assess(topic, old, sources, JSON.stringify(data))).toMatchObject({
      outcome: 'uncertain', note: { fact: old.fact, disputed: true },
    })
  }
  expect(() => assess(topic, old, sources, JSON.stringify({ ...correction, action: 'update_role' }))).toThrow()
})
