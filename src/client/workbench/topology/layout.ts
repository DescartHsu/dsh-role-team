// Layout uses seat identity. One role may hold several independent seats.
type SeatRef = { seatId: string; parentSeatId: string | null }
export type Branch = { id: string; parent?: string; children: string[] }
export type Position = {
  id: string
  x: number
  y: number
  row: number
  rail?: number
  indent?: boolean
  compact?: boolean
}
export const width = 184,
  height = 74
const gap = 42,
  step = height + 68,
  margin = 34

// Missing parents can occur during a reorganisation. Keep detached seats
// visible, without inventing a reporting line to the leader.
export function structure(seats: readonly SeatRef[], leader: string) {
  const nodes = new Map<string, Branch>()
  for (const { seatId } of seats) nodes.set(seatId, { id: seatId, children: [] })
  const roots: string[] = []
  const seen = new Set<string>()
  for (const { seatId, parentSeatId } of seats) {
    const parent =
      seatId !== leader && parentSeatId !== null && parentSeatId !== seatId ? nodes.get(parentSeatId) : undefined
    if (parent) nodes.get(seatId)!.parent = parent.id
  }
  for (const id of nodes.keys()) {
    if (seen.has(id)) continue
    const path = new Set<string>()
    let n = nodes.get(id)
    while (n && !seen.has(n.id)) {
      path.add(n.id)
      if (n.parent && path.has(n.parent)) delete n.parent
      n = n.parent ? nodes.get(n.parent) : undefined
    }
    for (const key of path) seen.add(key)
  }
  for (const b of nodes.values()) {
    if (b.parent) nodes.get(b.parent)!.children.push(b.id)
    else if (b.id === leader) roots.unshift(b.id)
    else roots.push(b.id)
  }
  return { nodes, roots }
}
export type Tree = ReturnType<typeof structure>
export function ancestors(tree: Tree, id: string) {
  const result = new Set<string>()
  let parent = tree.nodes.get(id)?.parent
  while (parent) {
    result.add(parent)
    parent = tree.nodes.get(parent)?.parent
  }
  return result
}

// In portrait, indent each branch along a clear vertical spine. Only leaf
// siblings share a row, so separate departments can never overlap.
function portrait(tree: Tree, folded: ReadonlySet<string>) {
  const positions = new Map<string, Position>()
  const stack = tree.roots.map((id) => ({ id, depth: 0 })).reverse()
  let row = 0,
    right = 0
  const inset = 26,
    stride = height + 42
  function place(id: string, x: number, row: number, indent: boolean, rail?: number) {
    positions.set(id, { id, x, y: inset + row * stride, row, indent, rail, compact: true })
    right = Math.max(right, x + width / 2)
  }
  while (stack.length) {
    const { id, depth } = stack.pop()!
    const list = folded.has(id) ? [] : tree.nodes.get(id)!.children
    const pair = list.length >= 2 && list.every((child) => !tree.nodes.get(child)!.children.length)
    const x = inset + width / 2 + depth * 36
    place(id, pair && !depth ? x + (width + gap) / 2 : x, row++, depth > 0)
    if (pair) {
      list.forEach((child, i) => {
        const cx = x + (i % 2) * (width + gap)
        place(child, cx, row + Math.floor(i / 2), false, list.length > 2 ? cx - width / 2 - 16 : undefined)
      })
      row += Math.ceil(list.length / 2)
    } else {
      for (let i = list.length - 1; i >= 0; i--) stack.push({ id: list[i], depth: depth + 1 })
    }
  }
  return { positions, w: right + inset, h: row * stride + 2 * inset - 42 }
}

// A wide group of terminal siblings shares vertical rails. A rail always
// connects back to the parent, never through another sibling's card.
export function arrange(tree: Tree, folded: ReadonlySet<string>, narrow = false) {
  if (narrow) return portrait(tree, folded)
  const positions = new Map<string, Position>()
  const plan = new Map<string, { span: number; cols: number; list: string[] }>()
  const queue = [...tree.roots]
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    if (!folded.has(id)) queue.push(...tree.nodes.get(id)!.children)
  }
  const pitch = width + gap
  for (let i = queue.length - 1; i >= 0; i--) {
    const id = queue[i]
    const list = folded.has(id) ? [] : tree.nodes.get(id)!.children
    const stack = list.length > 3 && list.every((child) => !tree.nodes.get(child)!.children.length)
    const cols = stack ? Math.ceil(Math.sqrt(list.length)) : 0
    const span = cols
      ? cols * pitch
      : Math.max(
          pitch,
          list.reduce((sum, c) => sum + plan.get(c)!.span, 0),
        )
    plan.set(id, { span, list, cols })
  }
  let left = 0,
    bottom = 0
  const place = (id: string, x: number, row: number, rail?: number) => {
    const y = margin + row * step
    positions.set(id, {
      id,
      x: x + margin - gap / 2,
      y,
      row,
      rail: rail === undefined ? undefined : rail + margin - gap / 2,
    })
    bottom = Math.max(bottom, y + height)
  }
  const work = tree.roots.map((id) => {
    const start = left
    left += plan.get(id)!.span
    return { id, start, row: 0 }
  })
  for (let k = 0; k < work.length; k++) {
    const { id, start, row } = work[k],
      { span, list, cols } = plan.get(id)!
    place(id, start + span / 2, row)
    if (cols) {
      list.forEach((child, i) => {
        const mid = start + ((i % cols) + 0.5) * pitch
        place(child, mid, row + 1 + Math.floor(i / cols), mid - width / 2 - 18)
      })
    } else {
      let x = start
      for (const child of list) {
        work.push({ id: child, start: x, row: row + 1 })
        x += plan.get(child)!.span
      }
    }
  }
  return { positions, w: Math.max(1, left - gap + 2 * margin), h: bottom + margin }
}
export type Plan = ReturnType<typeof arrange>

export function reporting(a: Position, b: Position) {
  const y = a.y + height,
    mid = y + (b.compact ? 22 : 34)
  if (b.indent) return `M${a.x - width / 2 + 10},${y} V${b.y + height / 2 - 10} q0,10 10,10 H${b.x - width / 2}`
  const end = b.rail ?? b.x
  const s = Math.sign(end - a.x)
  const r = Math.min(12, Math.abs(end - a.x) / 2)
  const trunk = s
    ? `M${a.x},${y} V${mid - r} Q${a.x},${mid} ${a.x + s * r},${mid} H${end - s * r} Q${end},${mid} ${end},${mid + r}`
    : `M${a.x},${y}`
  return b.rail === undefined
    ? trunk + ` V${b.y}`
    : trunk + ` V${b.y + height / 2 - 10} q0,10 10,10 H${b.x - width / 2}`
}

// Cross-branch routes run through the clear horizontal aisles. For distant
// rows use the outer edge so a line never cuts through an unrelated card.
export function route(a: Position, b: Position, tree: Tree, w: number) {
  if (tree.nodes.get(b.id)?.parent === a.id) return reporting(a, b)
  const y = a.y - 23,
    z = b.y - 23
  if (a.row === b.row) return `M${a.x},${a.y} V${y} H${b.x} V${b.y}`
  if (Math.abs(a.row - b.row) === 1) {
    const down = a.row < b.row,
      sy = a.y + (down ? height : 0),
      ey = b.y + (down ? 0 : height)
    const mid = (sy + ey) / 2 + (down ? 12 : -12)
    return `M${a.x},${sy} V${mid} H${b.x} V${ey}`
  }
  const edge = a.x + b.x > w ? w - 10 : 10
  return `M${a.x},${a.y} V${y} H${edge} V${z} H${b.x} V${b.y}`
}
