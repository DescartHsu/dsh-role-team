import { expect, it } from 'vitest'
import { classify, interests } from '../src/host/training/study-habits.js'
import { assess, publicTopics } from '../src/host/training/study-research.js'

it('filters paths, contact data and likely secrets before issuing automatic queries', () => {
  expect(publicTopics(JSON.stringify({ topics: [
    'Habasit 输送带 产品手册', 'D:\\资料\\项目', 'private@example.test', '手机号 13812345678',
    '密钥 abcdefg', 'https://example.test', 'Habasit 输送带 产品手册', 'food safety standards',
  ] }))).toEqual(['Habasit 输送带 产品手册', 'food safety standards'])
})

it('counts distinct questions, gives recent interests priority, and ages out old directions', () => {
  const now = Date.now()
  const base = { topics: [], enabled: true, notes: [], cursor: 0 }
  const first = classify('食品级 食品级 食品级', [], now)
  expect(interests({ ...base, signals: [first] }, now)).toEqual([])
  const signals = [first, first, classify('排查打滑故障', [], now), classify('跑偏如何排查', [], now)]
  expect(interests({ ...base, signals }, now).map(i => i.zh)).toEqual(['故障诊断', '食品接触与卫生'])
  expect(interests({ ...base, signals }, now + 31 * 86400000)).toEqual([])
  expect(classify('不要再研究食品级', [], now).kinds).toEqual([])
})

it('recognizes a role-specific public topic without storing an unmatched private term', () => {
  const topics = ['Belt elongation curves', 'Belt tracking methods']
  const at = Date.now()
  const signals = ['Explain elongation for PrivateCedar', 'How does elongation change?'].map(q => classify(q, topics, at))
  expect(JSON.stringify(signals)).not.toContain('PrivateCedar')
  expect(interests({ topics, enabled: true, notes: [], cursor: 0, signals }, at).map(f => f.en)).toEqual([topics[0]])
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
