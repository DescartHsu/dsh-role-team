import { deskPitch, rowPitch } from './commute.js'

export const capacity = 20

type Label = { x: number; y: number; width: number }

// Resolve neighbouring nameplates using projected coordinates only. Reading
// DOM sizes here would force a synchronous layout on every animation frame.
export function separateLabels(labels: Label[]) {
  const ordered = labels.map((label, i) => ({ ...label, i })).sort((a, b) => a.x - b.x)
  const positions = labels.map((label) => label.x)
  for (let pass = 0; pass < 3; pass++) {
    for (const [index, a] of ordered.entries()) {
      for (let j = index + 1; j < ordered.length; j++) {
        const b = ordered[j]
        const overlap = (a.width + b.width) / 2 + 3 - (positions[b.i] - positions[a.i])
        const dy = Math.abs(a.y - b.y)
        if (overlap <= 0 || dy >= 28) continue
        const shift = Math.min(1, (28 - dy) / 6) * overlap * 0.5
        positions[a.i] = Math.max(a.x - a.width * 0.43, positions[a.i] - shift)
        positions[b.i] = Math.min(b.x + b.width * 0.43, positions[b.i] + shift)
      }
    }
  }
  return positions
}

export function rowCenter(row: number, rows: number) {
  return (row - (rows - 1) / 2) * rowPitch + 0.56
}

// Balance partial rows around the centre line. A member owns exactly one
// desk, including on a partially occupied last floor.
export function layout(count: number, portrait: boolean) {
  const wide = count === 4 ? 2 : count <= 9 ? 3 : count <= 16 ? 4 : 5
  const short = Math.max(2, Math.ceil(count / wide))
  const columns = Math.max(2, Math.min(count, portrait ? short : wide))
  const rows = Math.max(1, Math.ceil(count / columns))
  const desks = Array.from({ length: rows }, (_, row) => {
    const size = Math.floor(count / rows) + Number(row < count % rows)
    const middle = row === 0 ? Math.floor((size - 1) / 2) : 0
    return Array.from({ length: size }, (_, i) => {
      const column = (i === 0 ? middle : i === middle ? 0 : i) + (columns - size) / 2
      return {
        column,
        row,
        x: (column - (columns - 1) / 2) * deskPitch - 0.51,
        z: rowCenter(row, rows),
      }
    })
  })
  return {
    columns,
    rows,
    desks: desks.flat(),
    span: columns * deskPitch + 1.8,
    d: rows * rowPitch + (rows === 1 ? 5.25 : 3.6),
  }
}
