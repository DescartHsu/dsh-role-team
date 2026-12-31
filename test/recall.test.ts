import { expect, it } from 'vitest'
import { recallQuery } from '../src/host/training/recall.js'

it('requires the entire requested identifier even when a sibling shares every other keyword', () => {
  const { score } = recallQuery('请查ＤＥＭＯ‑１２３４５６的产品目录')
  expect(score('（demo-123456）可用')).toBeGreaterThan(0)
  for (const sibling of ['DEMO-123456B', 'DEMO-1234560', 'XDEMO-123456', 'DEMO-123456-2',
    'DEMO-123456.B', 'DEMO-123456_B', 'ALT-123456', 'DEMO-12345']) {
    expect(score(sibling + ' 的产品目录', 'DEMO-123456')).toBe(0)
  }
  expect(score('额定值 30kg', 'DEMO-123456')).toBeGreaterThan(0)
  expect(score('产品目录')).toBe(0)
})

it('accepts each requested model in a comparison and keeps bare numeric identifiers distinct', () => {
  const { score } = recallQuery('对比 DEMO-123456 和 DEMO-123456B')
  expect(score('DEMO-123456')).toBeGreaterThan(0)
  expect(score('DEMO-123456B')).toBeGreaterThan(0)
  expect(score('DEMO-123456C')).toBe(0)
  expect(recallQuery('货号123456').score('货号1234561')).toBe(0)
  expect(recallQuery('货号123456').score('货号123456')).toBeGreaterThan(0)
})

it('keeps relevant Chinese and English matches but does not fall back to stop words or substrings', () => {
  expect(recallQuery('请问输送带怎么安装').score('安装方法', '输送带')).toBeGreaterThan(0)
  expect(recallQuery('What is the belt?').score('The seatbelt is blue')).toBe(0)
  expect(recallQuery('What is the belt?').score('A blue BELT.')).toBeGreaterThan(0)
  expect(recallQuery('请问？').score('请问？')).toBe(0)
  expect(recallQuery('...').score('unrelated')).toBe(0)
})
