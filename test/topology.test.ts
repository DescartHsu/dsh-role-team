import { describe, expect, it } from 'vitest'
import {
  structure,
  arrange,
  ancestors,
  width,
  height,
  reporting,
  route,
} from '../src/client/workbench/topology/layout.js'

describe('Team topology', () => {
  it('preserves the actual reporting links, even with missing parents, disconnected seats and cycles', () => {
    const seats = [
      ['child', 'lead'],
      ['other', 'missing'],
      ['lead', null],
      ['a', 'b'],
      ['b', 'a'],
      ['self', 'self'],
    ].map(([seatId, parentSeatId]) => ({ seatId: seatId!, parentSeatId }))
    const tree = structure(seats, 'lead')
    expect(tree.roots[0]).toBe('lead')
    expect(tree.nodes.get('other')?.parent).toBeUndefined()
    expect([...ancestors(tree, 'child')]).toEqual(['lead'])
    expect(ancestors(tree, 'a').size).toBeLessThan(2)
    expect(arrange(tree, new Set()).positions.size).toBe(6)
    expect(arrange(tree, new Set(['lead'])).positions.has('child')).toBe(false)
  })
  it('stacks departments vertically on phones while pairing leaf seats and respecting folds', () => {
    const tree = structure(
      [null, 0, 0, 0, 1, 1, 2, 2, 3, 3].map((parent, i) => ({
        seatId: String(i),
        parentSeatId: parent === null ? null : String(parent),
      })),
      '0',
    )
    const map = arrange(tree, new Set(), true)
    expect(map.w).toBeLessThan(510)
    expect(map.positions.get('4')!.y).toBe(map.positions.get('5')!.y)
    expect(map.positions.get('2')!.y).toBeGreaterThan(map.positions.get('5')!.y)
    const partial = arrange(tree, new Set(['2']), true)
    expect(partial.positions.has('6')).toBe(false)
    expect(partial.positions.get('3')!.y).toBeLessThan(map.positions.get('3')!.y)
  })
  it('fits wide terminal groups and deep subtrees without overlaps or missing reports', () => {
    const seats = Array.from({ length: 96 }, (_, i) => ({
      seatId: String(i),
      parentSeatId: i === 0 ? null : String(i <= 5 ? 0 : i <= 55 ? 1 : i < 75 ? 2 : i === 75 ? 3 : i - 1),
    }))
    const tree = structure(seats, '0')
    for (const narrow of [false, true]) {
      const plan = arrange(tree, new Set(), narrow)
      const points = Array.from(plan.positions.values())
      expect(points.length).toBe(seats.length)
      for (const p of points) {
        expect(p.x - width / 2 >= 0 && p.x + width / 2 <= plan.w && p.y + height <= plan.h).toBe(true)
        expect(points.some((q) => q !== p && Math.abs(p.x - q.x) < width && Math.abs(p.y - q.y) < height)).toBe(
          false,
        )
        const parent = tree.nodes.get(p.id)?.parent
        if (parent) {
          const a = plan.positions.get(parent)!
          expect(a.y).toBeLessThan(p.y)
          expect(reporting(a, p)).not.toContain('NaN')
        }
      }
      const a = plan.positions.get('0')!,
        b = plan.positions.get('95')!
      expect(route(a, b, tree, plan.w)).toMatch(/^M.*H.*V/)
      expect(ancestors(tree, '95').size).toBe(22)
    }
  })
})
