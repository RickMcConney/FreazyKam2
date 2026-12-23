// ALIGN AND DISTRIBUTE: lining the selected objects up on an edge or a centre line, and
// spacing them out evenly. Both only MOVE things — a translate per object, baked through
// `bakePathsSteps` like a drag, so the result is one undo step and one regenerate, and
// the constraints solve after it exactly as they do after a drag.
//
// THE UNIT IS THE OBJECT, NOT THE PATH. A group, a gear's parts or a DXF block moves as
// one (`transformObjects`), and so does a CONSTRAINT CHAIN: parts held at a distance and
// an angle from each other cannot be lined up separately without breaking what holds
// them, so they line up as one block, by the box of the parts that are selected. A part
// the selection does not include but a constraint ties to one that moves is carried by
// the solve, as in a drag.
//
// GROUND IS GROUND. A chain held to a stock edge cannot move along that axis
// (`dragReach`), so it is left where it is and counted, and the panel says so.
//
// Coordinates are CNC Y-up: a box's top is its maxY.

import type { ImportedPath } from '../importers/svgImporter'
import { getMultiBBox } from '../canvas/selectionUtils'
import { transformObjects } from '../store/pathGroups'
import { bodyKeyOf, constraintChains, dragReach, type Constraint } from '../store/constraints'
import { cellOfPoint, cellOffset, type Stock } from '../cam/sheets'

export interface Box { minX: number; minY: number; maxX: number; maxY: number }
export type Axis = 'x' | 'y'
export type AlignEdge = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom'

/**
 * One thing that moves as a whole: its paths, their box, and the axes the stock holds it
 * in. `objects` is how many selected objects constraints tie into it (1 when none do);
 * `chainIds` are the constraints of the chains it is in, which the canvas shows when they
 * get in the way.
 */
export interface AlignUnit {
  pathIds: string[]
  box: Box
  locked: ReadonlySet<Axis>
  objects?: number
  chainIds?: string[]
}

/** A move to bake: these paths, by this much. */
export interface UnitMove { pathIds: string[]; dx: number; dy: number }

/** What to bake, and how many objects stayed put because the stock holds them. */
export interface AlignResult { moves: UnitMove[]; held: number }

export const EDGE_AXIS: Record<AlignEdge, Axis> = {
  left: 'x', hcenter: 'x', right: 'x', top: 'y', vcenter: 'y', bottom: 'y',
}

export function unionBox(boxes: Box[]): Box {
  return {
    minX: Math.min(...boxes.map((b) => b.minX)), minY: Math.min(...boxes.map((b) => b.minY)),
    maxX: Math.max(...boxes.map((b) => b.maxX)), maxY: Math.max(...boxes.map((b) => b.maxY)),
  }
}

/** The sheet of stock the middle of `b` lies on, as a box (cam/sheets). */
export function sheetBoxOf(b: Box, stock: Stock): Box {
  const cell = cellOfPoint((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2, stock)
  const o = cellOffset(cell, stock)
  return { minX: o.x, minY: o.y, maxX: o.x + stock.widthMM, maxY: o.y + stock.heightMM }
}

/** `b` shrunk by `m` on every side: the sheet less its margin. */
export function insetBox(b: Box, m: number): Box {
  return { minX: b.minX + m, minY: b.minY + m, maxX: b.maxX - m, maxY: b.maxY - m }
}

/** The units as one: "As one block" lines up the selection's layout, not each object. */
export function asOneBlock(units: AlignUnit[]): AlignUnit {
  return {
    pathIds: units.flatMap((u) => u.pathIds),
    objects: units.reduce((n, u) => n + (u.objects ?? 1), 0),
    box: unionBox(units.map((u) => u.box)),
    locked: new Set(units.flatMap((u) => [...u.locked])),
  }
}

/**
 * The objects the selection is made of, with constraint chains joined into one.
 *
 * `paths` is the whole drawing: a chain and a body are read over all of it, though
 * only the selected paths move and only their box counts.
 */
export function alignUnits(
  selected: ImportedPath[],
  paths: ImportedPath[],
  constraints: Constraint[],
  stock: Stock,
): AlignUnit[] {
  const objects = transformObjects(selected)
  // Each object's bodies, and the chain each body is in.
  const chainOf = new Map<string, number>()
  const chains = constraintChains(paths, constraints)
  chains.forEach((ch, i) => { for (const b of ch.bodies) chainOf.set(b, i) })
  const bodiesOf = objects.map((obj) => [...new Set(obj.map((p) => bodyKeyOf(p, paths)))])
  // Join the objects that share a chain.
  const root = objects.map((_, i) => i)
  const find = (i: number): number => (root[i] === i ? i : (root[i] = find(root[i])))
  const firstInChain = new Map<number, number>()
  bodiesOf.forEach((bodies, i) => {
    for (const b of bodies) {
      const ch = chainOf.get(b)
      if (ch === undefined) continue
      const first = firstInChain.get(ch)
      if (first === undefined) firstInChain.set(ch, i)
      else root[find(i)] = find(first)
    }
  })
  const members = new Map<number, number[]>()
  objects.forEach((_, i) => {
    const r = find(i)
    members.set(r, [...(members.get(r) ?? []), i])
  })
  const units: AlignUnit[] = []
  for (const idx of members.values()) {
    const ps = idx.flatMap((i) => objects[i])
    const box = getMultiBBox(ps.map((p) => p.d))
    if (!box) continue
    const locked = new Set<Axis>()
    const inChains = new Set<number>()
    for (const b of new Set(idx.flatMap((i) => bodiesOf[i]))) {
      const ch = chainOf.get(b)
      if (ch === undefined) continue
      inChains.add(ch)
      for (const ax of dragReach(paths, constraints, stock, b).lockedAxes) locked.add(ax)
    }
    const chainIds = [...inChains].flatMap((ch) => chains[ch].constraints.map((c) => c.id))
    units.push({ pathIds: ps.map((p) => p.id), box, locked, objects: idx.length, chainIds })
  }
  return units
}

/**
 * The constraints that get in the way of lining up or spacing out along `axis`: the chains
 * that hold a unit to the stock in that axis, and — unless the selection moves as one
 * block anyway — the chains that tie selected objects together so they move as one.
 */
export function blockingConstraints(units: AlignUnit[], axis: Axis, asBlock: boolean): string[] {
  const ids = new Set<string>()
  for (const u of units) {
    if (u.locked.has(axis) || ((u.objects ?? 1) > 1 && !asBlock)) for (const id of u.chainIds ?? []) ids.add(id)
  }
  return [...ids]
}

/**
 * Line each unit's `edge` up with the same edge of its frame: the selection's box, or
 * the sheet the unit is on. `frameOf` is given the unit's box so each can have its own
 * sheet.
 */
export function alignMoves(units: AlignUnit[], edge: AlignEdge, frameOf: (b: Box) => Box): AlignResult {
  const axis = EDGE_AXIS[edge]
  const at = (b: Box): number => {
    switch (edge) {
      case 'left': return b.minX
      case 'right': return b.maxX
      case 'hcenter': return (b.minX + b.maxX) / 2
      case 'bottom': return b.minY
      case 'top': return b.maxY
      case 'vcenter': return (b.minY + b.maxY) / 2
    }
  }
  const moves: UnitMove[] = []
  let held = 0
  for (const u of units) {
    const d = at(frameOf(u.box)) - at(u.box)
    if (Math.abs(d) < 1e-9) continue
    if (u.locked.has(axis)) { held++; continue }
    moves.push({ pathIds: u.pathIds, dx: axis === 'x' ? d : 0, dy: axis === 'y' ? d : 0 })
  }
  return { moves, held }
}

/** The fewest units Distribute needs: two to space over a sheet or by a set gap, else three. */
export function distributeMinimum(gapMM: number | null, span: Box | null): number {
  return gapMM === null && span === null ? 3 : 2
}

/**
 * Space the units out along `axis` with equal gaps between their boxes — the gaps, not
 * the centres, so parts of different sizes stand evenly apart. Left to right across,
 * top to bottom down (reading order). Only the spacing changes: the row stays where it
 * is, and nothing is pushed to an edge.
 *
 * A UNIT THE STOCK HOLDS ON THIS AXIS STAYS, AND THE REST ARE SPACED AROUND IT — it is a
 * fixed point of the row, not left out of it, so a loose part beside a held one still
 * moves up to it.
 *
 *  - gap `null`: the room between fixed points is shared out evenly, piece by piece. The
 *    fixed points are the held units, and the first and the last unit — or, with a span
 *    (the sheet less its margin), the span's edges, which the outer parts are put against;
 *    the margin is what keeps them off the sheet's own edge.
 *  - a gap in mm: that gap exactly, the row built out from the first held unit, else
 *    about its own middle, or centred on the sheet when there is a span. A second held
 *    unit cannot follow and stays where it is (counted in `held`).
 */
export function distributeMoves(units: AlignUnit[], axis: Axis, gapMM: number | null, span: Box | null): AlignResult {
  if (units.length < distributeMinimum(gapMM, span)) return { moves: [], held: 0 }
  // Along the axis in reading order: lo is where a unit starts, size how much it takes.
  const lo = (b: Box) => (axis === 'x' ? b.minX : -b.maxY)
  const size = (b: Box) => (axis === 'x' ? b.maxX - b.minX : b.maxY - b.minY)
  const sorted = [...units].sort((a, b) => (lo(a.box) + size(a.box) / 2) - (lo(b.box) + size(b.box) / 2))
  const fixed = sorted.map((u) => u.locked.has(axis))
  const target = new Array<number>(sorted.length)   // where each unit's lo should go

  if (gapMM !== null) {
    const n = sorted.length
    const total = sorted.reduce((s, u) => s + size(u.box), 0)
    const anchor = fixed.indexOf(true)
    let start: number
    if (anchor >= 0) {
      const before = sorted.slice(0, anchor).reduce((s, u) => s + size(u.box), 0)
      start = lo(sorted[anchor].box) - before - gapMM * anchor
    } else {
      const rowLo = Math.min(...sorted.map((u) => lo(u.box)))
      const rowHi = Math.max(...sorted.map((u) => lo(u.box) + size(u.box)))
      const middle = span ? lo(span) + size(span) / 2 : (rowLo + rowHi) / 2
      start = middle - (total + gapMM * (n - 1)) / 2
    }
    let cursor = start
    sorted.forEach((u, i) => { target[i] = cursor; cursor += size(u.box) + gapMM })
  } else {
    // The fixed points, as the stretch each one covers. A sheet edge covers nothing.
    const posts: { i: number; lo: number; hi: number }[] = []
    if (span) posts.push({ i: -1, lo: lo(span), hi: lo(span) })
    sorted.forEach((u, i) => {
      if (fixed[i] || (!span && (i === 0 || i === sorted.length - 1))) {
        posts.push({ i, lo: lo(u.box), hi: lo(u.box) + size(u.box) })
        target[i] = lo(u.box)
      }
    })
    if (span) posts.push({ i: sorted.length, lo: lo(span) + size(span), hi: lo(span) + size(span) })
    // Between each two fixed points, the loose units share the room evenly. A span's edge
    // takes no gap: the part beside it is put against it. One part alone between the two
    // edges is centred.
    const isEdge = (post: { i: number }) => post.i < 0 || post.i >= sorted.length
    for (let k = 0; k + 1 < posts.length; k++) {
      const a = posts[k], b = posts[k + 1]
      const inner = sorted.slice(a.i + 1, b.i)
      if (inner.length === 0) continue
      const room = b.lo - a.hi - inner.reduce((s, u) => s + size(u.box), 0)
      const gaps = inner.length + 1 - (isEdge(a) ? 1 : 0) - (isEdge(b) ? 1 : 0)
      const gap = gaps > 0 ? room / gaps : 0
      let cursor = a.hi + (gaps > 0 ? (isEdge(a) ? 0 : gap) : room / 2)
      inner.forEach((u, j) => { target[a.i + 1 + j] = cursor; cursor += size(u.box) + gap })
    }
  }

  const moves: UnitMove[] = []
  let held = 0
  sorted.forEach((u, i) => {
    const d = target[i] - lo(u.box)
    if (Math.abs(d) < 1e-9) return
    if (fixed[i]) { held++; return }
    // lo() runs down the page for y, so a move along it is a move of -d in Y-up.
    moves.push({ pathIds: u.pathIds, dx: axis === 'x' ? d : 0, dy: axis === 'y' ? -d : 0 })
  })
  return { moves, held }
}
