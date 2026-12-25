import { describe, it, expect } from 'vitest'
import { resolveStartZ, listFlatFloorOps, clearingDepthMM, startInputForOp, resolveStartZForOp, strokeFootprintD, profileCutMarginMM } from './startHeight'
import { maxCutRadiusMM } from './geom'
import { getBBox } from '../canvas/selectionUtils'
import type { Tool } from '../store/toolStore'
import type { AnyOperation } from '../store/toolpathStore'
import type { ImportedPath } from '../store/pathsStore'

// ─── Fixtures ─────────────────────────────────────────────────────────────────

const STOCK = { widthMM: 200, heightMM: 200 }

// A 6 mm end mill unless told otherwise.
const tool = (over: Partial<Tool> = {}): Tool => ({
  id: 't', name: 'Tool', type: 'endmill', diameterMM: 6, fluteCount: 2,
  rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 20, ...over,
})
// A 5°-per-side taper with a 1 mm tip ball: it STORES 1 mm and cuts about 3.6 mm wide.
const TOOLS = [tool()]
const TAPER = tool({ type: 'taper', diameterMM: 1, vbitAngleDeg: 5, maxDepthMM: 20 })

const rect = (x: number, y: number, w: number, h: number) =>
  `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`

// Two half-arcs, the same way shapeGenerators emits circles.
const circle = (cx: number, cy: number, r: number) =>
  `M ${cx - r} ${cy} A ${r} ${r} 0 0 0 ${cx + r} ${cy} A ${r} ${r} 0 0 0 ${cx - r} ${cy} Z`

const path = (id: string, d: string): ImportedPath =>
  ({ id, name: id, d, visible: true, color: '#fff' })

const pocket = (
  id: string,
  pathId: string,
  depthMM: number,
  extra: Partial<AnyOperation> = {},
): AnyOperation => ({
  id, name: `Pocket ${id}`, type: 'pocket', toolId: 't', status: 'done', segments: [],
  color: '#f00', visible: true, pathId, islandIds: [], depthMM, stepDownMM: 1,
  stepoverPercent: 40, passAngleDeg: 0, direction: 'climb', strategy: 'raster', rampIn: false,
  ...extra,
} as AnyOperation)

const auto = { mode: 'auto' } as const

// ─── Auto resolution ──────────────────────────────────────────────────────────

describe('resolveStartZ — auto', () => {
  it('starts on the floor of a pocket the footprint sits inside', () => {
    const paths = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(5, 5, 40, 40))]
    const ops = [pocket('op1', 'outer', 2)]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(-2)
    expect(r.sourceOpId).toBe('op1')
  })

  // The bbox of a square inscribed in a round pocket pokes outside it at the corners even
  // though the square itself is well inside — resolving on the outline, not the bbox, is
  // what keeps this from falling back to stock top.
  it('handles a square footprint inside a ROUND pocket', () => {
    const paths = [path('outer', circle(50, 50, 30)), path('inner', rect(35, 35, 30, 30))]
    const ops = [pocket('op1', 'outer', 2)]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(-2)
  })

  it('nested pockets stack: a 2 mm pocket in a 2 mm pocket leaves its floor at -4', () => {
    const paths = [
      path('outer', rect(0, 0, 50, 50)),
      path('middle', rect(5, 5, 40, 40)),
      path('inner', rect(15, 15, 10, 10)),
    ]
    const ops = [pocket('op1', 'outer', 2), pocket('op2', 'middle', 2, { startFrom: auto })]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[2].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(-4)
    expect(r.sourceOpId).toBe('op2')
  })

  it('an inner pocket left on stock top does NOT deepen the floor below it', () => {
    const paths = [
      path('outer', rect(0, 0, 50, 50)),
      path('middle', rect(5, 5, 40, 40)),
      path('inner', rect(15, 15, 10, 10)),
    ]
    // op2 explicitly starts at stock top, so its floor is -2 — the same as op1's.
    const ops = [pocket('op1', 'outer', 2), pocket('op2', 'middle', 2, { startFrom: { mode: 'stock' } })]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[2].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(-2)
  })

  it('falls back to stock top when part of the footprint is over uncut stock', () => {
    const paths = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(40, 40, 30, 30))]
    const ops = [pocket('op1', 'outer', 2)]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(0)
    expect(r.label).toMatch(/uncut stock/)
  })

  it('falls back to stock top when nothing was cut there at all', () => {
    const paths = [path('outer', rect(0, 0, 50, 50)), path('far', rect(100, 100, 10, 10))]
    const ops = [pocket('op1', 'outer', 2)]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(0)
    expect(r.label).toMatch(/nothing cut here yet/)
  })

  // Cut margin is how far the cut reaches PAST the path: an outside profile of a shape
  // that only just fits inside the pocket swings its tool over the uncut wall.
  it('the cut margin can push a footprint past the pocket wall', () => {
    const paths = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(2, 2, 46, 46))]
    const ops = [pocket('op1', 'outer', 2)]
    const inside = resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    const outside = resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 6 }, ops, paths, STOCK, TOOLS)
    expect(inside.zMM).toBe(-2)
    expect(outside.zMM).toBe(0)
  })

  it('a pocket island is not cut, so a footprint over it stays at stock top', () => {
    const paths = [
      path('outer', rect(0, 0, 50, 50)),
      path('island', rect(20, 20, 20, 20)),
      path('inner', rect(24, 24, 12, 12)),
    ]
    const ops = [pocket('op1', 'outer', 2, { islandIds: ['island'] } as Partial<AnyOperation>)]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[2].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(0)
  })

  // Residual height at a point is the DEEPEST floor covering it, and the start is the
  // highest of those over the footprint.
  it('a deeper pocket overlapping a shallower one wins', () => {
    const paths = [path('a', rect(0, 0, 50, 50)), path('b', rect(0, 0, 50, 50)), path('inner', rect(10, 10, 10, 10))]
    const ops = [pocket('op1', 'a', 2), pocket('op2', 'b', 3)]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[2].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(-3)
  })

  it('a footprint spanning two depths takes the shallower one', () => {
    const paths = [
      path('a', rect(0, 0, 30, 50)),    // left half, 2 mm
      path('b', rect(30, 0, 30, 50)),   // right half, 5 mm
      path('inner', rect(20, 20, 20, 10)),  // straddles the seam
    ]
    const ops = [pocket('op1', 'a', 2), pocket('op2', 'b', 5)]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[2].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(-2)
  })

  it('only operations BEFORE this one count', () => {
    const paths = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(5, 5, 40, 40))]
    // The pocket is listed AFTER the op being resolved, so it hasn't run yet.
    const ops = [pocket('me', 'inner', 1, { startFrom: auto }), pocket('op1', 'outer', 2)]
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0, opId: 'me' }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(0)
  })

  it('ignores operation types that leave no flat floor', () => {
    const paths = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(5, 5, 40, 40))]
    const vcarve = {
      id: 'v1', name: 'V-Carve', type: 'vcarve', toolId: 't', status: 'done', segments: [],
      color: '#0f0', visible: true, pathId: 'outer', islandIds: [], maxDepthMM: 2, angleDeg: 90,
    } as AnyOperation
    const r = resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 }, [vcarve], paths, STOCK, TOOLS)
    expect(r.zMM).toBe(0)
  })
})

// ─── Explicit modes ───────────────────────────────────────────────────────────

describe('resolveStartZ — explicit modes', () => {
  const paths = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(5, 5, 40, 40))]
  const ops = [pocket('op1', 'outer', 2)]

  // Operations saved before start heights existed have no `startFrom`; they must keep
  // emitting exactly the G-code they always did.
  it('a missing startFrom means stock top, not auto', () => {
    const r = resolveStartZ({ footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(0)
  })

  it('stock pins the start at 0 even when a floor is available', () => {
    const r = resolveStartZ({ startFrom: { mode: 'stock' }, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(0)
  })

  it('op takes the named operation floor without any coverage test', () => {
    const away = [path('outer', rect(0, 0, 50, 50)), path('far', rect(100, 100, 10, 10))]
    const r = resolveStartZ({ startFrom: { mode: 'op', opId: 'op1' }, footprintD: away[1].d, cutMarginMM: 0 }, ops, away, STOCK, TOOLS)
    expect(r.zMM).toBe(-2)
  })

  it('op pointing at a deleted operation falls back to stock top', () => {
    const r = resolveStartZ({ startFrom: { mode: 'op', opId: 'gone' }, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS)
    expect(r.zMM).toBe(0)
  })

  it('manual is taken as given, clamped to at most stock top', () => {
    expect(resolveStartZ({ startFrom: { mode: 'manual', zMM: -7 }, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS).zMM).toBe(-7)
    expect(resolveStartZ({ startFrom: { mode: 'manual', zMM: 3 }, footprintD: paths[1].d, cutMarginMM: 0 }, ops, paths, STOCK, TOOLS).zMM).toBe(0)
  })
})

// ─── Dropdown candidates ──────────────────────────────────────────────────────

describe('listFlatFloorOps', () => {
  it('reports each floor at the depth it actually reaches', () => {
    const paths = [path('outer', rect(0, 0, 50, 50)), path('middle', rect(5, 5, 40, 40))]
    const ops = [pocket('op1', 'outer', 2), pocket('op2', 'middle', 2, { startFrom: auto })]
    expect(listFlatFloorOps(ops, paths, STOCK, TOOLS)).toEqual([
      { opId: 'op1', name: 'Pocket op1', zMM: -2 },
      { opId: 'op2', name: 'Pocket op2', zMM: -4 },
    ])
  })

  it('excludes the operation being edited and everything after it', () => {
    const paths = [path('outer', rect(0, 0, 50, 50)), path('middle', rect(5, 5, 40, 40))]
    const ops = [pocket('op1', 'outer', 2), pocket('op2', 'middle', 2)]
    expect(listFlatFloorOps(ops, paths, STOCK, TOOLS, 'op2').map((c) => c.opId)).toEqual(['op1'])
  })
})

// ─── Per-operation inputs ─────────────────────────────────────────────────────
//
// startInputForOp is the single definition of "what does this op sit on", shared by
// generation, by the stamp recording what generation used, and by the staleness check
// comparing the two. If it drifted, those three would disagree about an op's start height.

describe('startInputForOp', () => {
  const paths = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(5, 5, 40, 40))]
  const tools = [tool()]

  const profileOp = (side: 'outside' | 'inside' | 'centerline'): AnyOperation => ({
    id: 'pr', name: 'Profile', type: 'profile', toolId: 't', status: 'done', segments: [],
    color: '#00f', visible: true, pathId: 'inner', side, depthMM: 3, stepDownMM: 1,
    direction: 'climb', rampIn: false,
  } as AnyOperation)

  it('pocket and v-carve stay inside their outline (margin 0)', () => {
    expect(startInputForOp(pocket('op1', 'inner', 2), paths, tools)?.cutMarginMM).toBe(0)
    const vcarve = {
      id: 'v', name: 'V', type: 'vcarve', toolId: 't', status: 'done', segments: [], color: '#0f0',
      visible: true, pathId: 'inner', islandIds: [], maxDepthMM: 2, angleDeg: 90,
    } as AnyOperation
    expect(startInputForOp(vcarve, paths, tools)?.cutMarginMM).toBe(0)
  })

  it('profile margin follows the cut side', () => {
    expect(startInputForOp(profileOp('outside'), paths, tools)?.cutMarginMM).toBe(6)
    expect(startInputForOp(profileOp('centerline'), paths, tools)?.cutMarginMM).toBe(3)
    expect(startInputForOp(profileOp('inside'), paths, tools)?.cutMarginMM).toBe(0)
  })

  it('widens a profile by what the tool CUTS, not by a taper\'s stored tip', () => {
    // A taper stores its tip ball as diameterMM; its body opens out to maxCutRadiusMM.
    const wide = 2 * maxCutRadiusMM(TAPER)
    expect(wide).toBeGreaterThan(3)
    const taperOp = (side: 'outside' | 'centerline') =>
      ({ ...profileOp(side), toolId: TAPER.id } as AnyOperation)
    expect(startInputForOp(taperOp('outside'), paths, [TAPER])?.cutMarginMM).toBeCloseTo(wide, 9)
    expect(startInputForOp(taperOp('centerline'), paths, [TAPER])?.cutMarginMM).toBeCloseTo(wide / 2, 9)
  })

  it('profile margin carries the allowance: out on the outside, past the line on the inside', () => {
    expect(profileCutMarginMM('outside', tool(), 0.5)).toBe(6.5)
    expect(profileCutMarginMM('inside', tool(), 0.5)).toBe(0)
    expect(profileCutMarginMM('inside', tool(), -0.4)).toBe(0.4)
    expect(profileCutMarginMM('outside', undefined)).toBe(0)
  })

  it('profile margin widens an outside cut by its finishing pass, whose depth passes run further out', () => {
    expect(profileCutMarginMM('outside', tool(), 0.5, 0.3)).toBeCloseTo(6.8, 9)
    // An inside cut's depth passes move further IN: nothing reaches past the line.
    expect(profileCutMarginMM('inside', tool(), 0, 0.3)).toBe(0)
    expect(startInputForOp({ ...profileOp('outside'), finishPassMM: 0.3 } as AnyOperation, paths, [tool()])?.cutMarginMM)
      .toBeCloseTo(6.3, 9)
  })

  it('is null for operation types with no start-height support', () => {
    const surface = {
      id: 's', name: 'Surface', type: 'surface', toolId: 't', status: 'done', segments: [], color: '#0ff',
      visible: true, depthMM: 1, stepDownMM: 1, stepoverPercent: 50, passAngleDeg: 0,
    } as AnyOperation
    expect(startInputForOp(surface, paths, tools)).toBeNull()
  })

  const drillOp = (over: Partial<Record<string, unknown>> = {}): AnyOperation => ({
    id: 'd', name: 'Drill', type: 'drill', toolId: 't', status: 'done', segments: [], color: '#0ff',
    visible: true, drillMode: 'peck', points: [], depthMM: 3, stepDownMM: 1, ...over,
  } as AnyOperation)

  it('takes a drill\'s footprint from its source path, with no margin', () => {
    // The bore's wall IS the path — a helical drill never swings outside its circle.
    const input = startInputForOp(drillOp({ pathId: 'inner' }), paths, tools)
    expect(input?.cutMarginMM).toBe(0)
    expect(input?.footprintD).toBe(paths[1].d)
  })

  it('builds a footprint from clicked peck points when there is no path', () => {
    // Hand-placed points have no path to stand for them, but they still have to
    // know whether they land on a pocket floor or on bare stock. The footprint is
    // then the holes themselves: one disc of the tool per point.
    const input = startInputForOp(drillOp({ points: [{ x: 10, y: 10 }, { x: 20, y: 20 }] }), paths, tools)
    expect(input?.footprintD).toMatch(/^M 7 10 A 3 3 .* M 17 20 A 3 3 /)
    expect(input?.cutMarginMM).toBe(0)
  })

  it('is null for a drill with neither a path nor any points', () => {
    expect(startInputForOp(drillOp(), paths, tools)).toBeNull()
    expect(startInputForOp(drillOp({ points: [{ x: 1, y: 1 }] }), paths, [tool({ diameterMM: 0 })])).toBeNull()
  })

  it('is null when the source path is gone', () => {
    expect(startInputForOp(pocket('op1', 'missing', 2), paths, tools)).toBeNull()
  })
})

describe('resolveStartZForOp', () => {
  const paths = [
    path('outer', rect(0, 0, 50, 50)),
    path('middle', rect(5, 5, 40, 40)),
    path('inner', rect(15, 15, 10, 10)),
  ]
  const tools = [tool()]

  it('resolves a nested chain the same way generation does', () => {
    const op1 = pocket('op1', 'outer', 2)
    const op2 = pocket('op2', 'middle', 2, { startFrom: auto })
    const op3 = pocket('op3', 'inner', 1, { startFrom: auto })
    const ops = [op1, op2, op3]
    expect(resolveStartZForOp(op1, ops, paths, STOCK, tools).zMM).toBe(0)
    expect(resolveStartZForOp(op2, ops, paths, STOCK, tools).zMM).toBe(-2)
    expect(resolveStartZForOp(op3, ops, paths, STOCK, tools).zMM).toBe(-4)
  })

  // The crash B6 was about. A taper profile runs 2.5 mm inside a 5 mm pocket's wall. Sized
  // by its 1 mm tip, its footprint fitted inside the pocket and it started on the pocket
  // FLOOR — while the body of the bit, 3.6 mm across at depth, reached over the wall into
  // stock at full height. Sized by what it cuts, the footprint spans both levels, and a
  // footprint spanning two levels starts at the higher one.
  it('a taper profile near a pocket wall starts above the stock it reaches over', () => {
    const pocketPaths = [path('pk', rect(0, 0, 50, 50)), path('pr', rect(2.5, 2.5, 45, 45))]
    const pk = pocket('pk', 'pk', 5)
    const pr = {
      id: 'pr', name: 'Profile', type: 'profile', toolId: TAPER.id, status: 'done', segments: [],
      color: '#00f', visible: true, pathId: 'pr', side: 'outside', depthMM: 1, stepDownMM: 1,
      direction: 'climb', rampIn: false, startFrom: auto,
    } as AnyOperation
    expect(resolveStartZForOp(pr, [pk, pr], pocketPaths, STOCK, [TAPER]).zMM).toBe(0)
    // …and the same geometry with a tool that really is 1 mm wide does sit on the floor,
    // so the answer above is the taper's width at work, not the fixture.
    const narrow = tool({ diameterMM: 1 })
    expect(resolveStartZForOp(pr, [pk, pr], pocketPaths, STOCK, [narrow]).zMM).toBe(-5)
  })

  // The drift the invalidation pass looks for: op3's own settings never changed, but
  // reordering it above op2 puts it on a different floor.
  it('reordering an operation changes what it starts from', () => {
    const op1 = pocket('op1', 'outer', 2)
    const op2 = pocket('op2', 'middle', 2, { startFrom: auto })
    const op3 = pocket('op3', 'inner', 1, { startFrom: auto })
    expect(resolveStartZForOp(op3, [op1, op2, op3], paths, STOCK, tools).zMM).toBe(-4)
    expect(resolveStartZForOp(op3, [op1, op3, op2], paths, STOCK, tools).zMM).toBe(-2)
    expect(resolveStartZForOp(op3, [op3, op1, op2], paths, STOCK, tools).zMM).toBe(0)
  })

  it('deleting the operation underneath raises the start back to stock top', () => {
    const op1 = pocket('op1', 'outer', 2)
    const op3 = pocket('op3', 'inner', 1, { startFrom: auto })
    expect(resolveStartZForOp(op3, [op1, op3], paths, STOCK, tools).zMM).toBe(-2)
    expect(resolveStartZForOp(op3, [op3], paths, STOCK, tools).zMM).toBe(0)
  })

  // ─── Helical bores leave a floor ───────────────────────────────────────────
  //
  // Reported from the app: a small hole placed inside a big one, with the big one drilled
  // first, still started at Z0. An end mill spiralling a hole takes the WHOLE disc out to
  // a flat bottom — it leaves a round pocket — so the small hole starts on that bottom.

  const helical = (
    id: string,
    pathId: string | undefined,
    depthMM: number,
    holes: { cx: number; cy: number; radiusMM: number }[],
    extra: Partial<AnyOperation> = {},
  ): AnyOperation => ({
    id, name: `Bore ${id}`, type: 'drill', toolId: 't', status: 'done', segments: [],
    color: '#0ff', visible: true, drillMode: 'helical', points: [], pathId,
    helicalHoles: holes, depthMM, stepDownMM: 1, ...extra,
  } as AnyOperation)

  it('a hole drilled inside a helically bored hole starts on that bore\'s bottom', () => {
    const drillPaths = [path('big', circle(50, 50, 12)), path('small', circle(50, 50, 4))]
    const big = helical('b1', 'big', 3, [{ cx: 50, cy: 50, radiusMM: 12 }])
    const small = helical('b2', 'small', 5, [{ cx: 50, cy: 50, radiusMM: 4 }], { startFrom: auto })
    expect(resolveStartZForOp(small, [big, small], drillPaths, STOCK, tools).zMM).toBe(-3)
  })

  it('a bore drilled SECOND is not a floor for the one before it', () => {
    const drillPaths = [path('big', circle(50, 50, 12)), path('small', circle(50, 50, 4))]
    const big = helical('b1', 'big', 3, [{ cx: 50, cy: 50, radiusMM: 12 }])
    const small = helical('b2', 'small', 5, [{ cx: 50, cy: 50, radiusMM: 4 }], { startFrom: auto })
    expect(resolveStartZForOp(small, [small, big], drillPaths, STOCK, tools).zMM).toBe(0)
  })

  it('a bore sticking out past the one under it reaches uncut stock, so starts at stock top', () => {
    const drillPaths = [path('big', circle(50, 50, 12)), path('off', circle(60, 50, 4))]
    const big = helical('b1', 'big', 3, [{ cx: 50, cy: 50, radiusMM: 12 }])
    const off = helical('b2', 'off', 5, [{ cx: 60, cy: 50, radiusMM: 4 }], { startFrom: auto })
    expect(resolveStartZForOp(off, [big, off], drillPaths, STOCK, tools).zMM).toBe(0)
  })

  it('a bore in a pocket floor puts ITS floor that much deeper', () => {
    // The bore starts on the pocket floor at -2 and cuts 3 more, so the hole it leaves is
    // at -5 — not at -3. A start height read from its own depth alone would plunge 2 mm
    // of solid stock on anything that followed it into the hole.
    const drillPaths = [
      path('outer', rect(0, 0, 100, 100)),
      path('big', circle(50, 50, 12)),
      path('small', circle(50, 50, 4)),
    ]
    const pkt = pocket('p1', 'outer', 2)
    const big = helical('b1', 'big', 3, [{ cx: 50, cy: 50, radiusMM: 12 }], { startFrom: auto })
    const small = helical('b2', 'small', 5, [{ cx: 50, cy: 50, radiusMM: 4 }], { startFrom: auto })
    const ops = [pkt, big, small]
    expect(resolveStartZForOp(big, ops, drillPaths, STOCK, tools).zMM).toBe(-2)
    expect(resolveStartZForOp(small, ops, drillPaths, STOCK, tools).zMM).toBe(-5)
  })

  it('a PECK hole leaves no floor — its point is a cone, not a flat bottom', () => {
    const drillPaths = [path('big', circle(50, 50, 12)), path('small', circle(50, 50, 4))]
    const peck = {
      id: 'p', name: 'Peck', type: 'drill', toolId: 't', status: 'done', segments: [], color: '#0ff',
      visible: true, drillMode: 'peck', points: [{ x: 50, y: 50 }], pathId: 'big',
      depthMM: 3, stepDownMM: 1,
    } as AnyOperation
    const small = helical('b2', 'small', 5, [{ cx: 50, cy: 50, radiusMM: 4 }], { startFrom: auto })
    expect(resolveStartZForOp(small, [peck, small], drillPaths, STOCK, tools).zMM).toBe(0)
  })

  it('offers a helical bore in the Start dropdown alongside pockets', () => {
    const drillPaths = [path('big', circle(50, 50, 12)), path('small', circle(50, 50, 4))]
    const big = helical('b1', 'big', 3, [{ cx: 50, cy: 50, radiusMM: 12 }])
    const small = helical('b2', 'small', 5, [{ cx: 50, cy: 50, radiusMM: 4 }], { startFrom: auto })
    expect(listFlatFloorOps([big, small], drillPaths, STOCK, TOOLS, 'b2'))
      .toEqual([{ opId: 'b1', name: 'Bore b1', zMM: -3 }])
  })

  it('unsupported types always start at stock top', () => {
    const op1 = pocket('op1', 'outer', 2)
    const drill = {
      id: 'd', name: 'Drill', type: 'drill', toolId: 't', status: 'done', segments: [], color: '#0ff',
      visible: true, drillMode: 'peck', points: [], depthMM: 3, stepDownMM: 1, startFrom: auto,
    } as AnyOperation
    expect(resolveStartZForOp(drill, [op1, drill], paths, STOCK, tools).zMM).toBe(0)
  })
})

// ─── Cross-call floor memo ────────────────────────────────────────────────────
//
// Floors are memoised at module scope across calls (a generation run resolves the same
// chain dozens of times). The memo is keyed on every setting a floor depends on, so what
// these pin is the INVALIDATION: an edit that moves a floor must be seen, and a write that
// cannot move one — segments, status — must not throw the memo away. Each case resolves
// once to warm the memo before the edit, so a stale hit would show up as the old answer.
describe('resolveStartZ — floor memo invalidation', () => {
  const paths = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(10, 10, 20, 20))]

  it('sees a changed depth on the operation underneath', () => {
    expect(resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 },
      [pocket('op1', 'outer', 2)], paths, STOCK, TOOLS).zMM).toBe(-2)
    expect(resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 },
      [pocket('op1', 'outer', 5)], paths, STOCK, TOOLS).zMM).toBe(-5)
  })

  it('sees a changed path under an unchanged operation', () => {
    const ops = [pocket('op1', 'outer', 2)]
    expect(resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 },
      ops, paths, STOCK, TOOLS).zMM).toBe(-2)
    // Same op, same depth — but its boundary no longer reaches the footprint, so the
    // footprint is back over uncut stock.
    const moved = [paths[0] && path('outer', rect(100, 100, 20, 20)), paths[1]] as ImportedPath[]
    expect(resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 },
      ops, moved, STOCK, TOOLS).zMM).toBe(0)
  })

  it('sees a changed island list', () => {
    const withIsland = [path('outer', rect(0, 0, 50, 50)), path('inner', rect(10, 10, 20, 20)),
      path('isl', rect(5, 5, 40, 40))]
    const ops = [pocket('op1', 'outer', 2)]
    expect(resolveStartZ({ startFrom: auto, footprintD: withIsland[1].d, cutMarginMM: 0 },
      ops, withIsland, STOCK, TOOLS).zMM).toBe(-2)
    // The island swallows the ground the footprint sits on, so nothing is cut there.
    const ops2 = [pocket('op1', 'outer', 2, { islandIds: ['isl'] })]
    expect(resolveStartZ({ startFrom: auto, footprintD: withIsland[1].d, cutMarginMM: 0 },
      ops2, withIsland, STOCK, TOOLS).zMM).toBe(0)
  })

  it('sees a changed stock size (surfacing covers the whole blank)', () => {
    const surface = {
      id: 's', name: 'Surface', type: 'surface', toolId: 't', status: 'done', segments: [],
      color: '#0f0', visible: true, depthMM: 1, stepDownMM: 1, stepoverPercent: 40, passAngleDeg: 0,
    } as AnyOperation
    const foot = rect(100, 100, 20, 20)
    expect(resolveStartZ({ startFrom: auto, footprintD: foot, cutMarginMM: 0 },
      [surface], paths, { widthMM: 200, heightMM: 200 }, TOOLS).zMM).toBe(-1)
    // A blank too small to reach the footprint leaves it over uncut stock.
    expect(resolveStartZ({ startFrom: auto, footprintD: foot, cutMarginMM: 0 },
      [surface], paths, { widthMM: 60, heightMM: 60 }, TOOLS).zMM).toBe(0)
  })

  it('keeps the memo across segment and status writes', () => {
    const before = pocket('op1', 'outer', 2)
    expect(resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 },
      [before], paths, STOCK, TOOLS).zMM).toBe(-2)
    // Same floor-defining settings, different segments/status — the answer must not move.
    const after = pocket('op1', 'outer', 2, {
      status: 'needs-update', segments: [{ x: 1, y: 2, z: -2, rapid: false }],
    })
    expect(resolveStartZ({ startFrom: auto, footprintD: paths[1].d, cutMarginMM: 0 },
      [after], paths, STOCK, TOOLS).zMM).toBe(-2)
  })
})

describe('a cut that reaches past its own outline', () => {
  // The same square twice: 5 mm deep, then 3 more. Wherever the second one bites past the line
  // it meets the wall the first left, standing full height.
  const same = [path('a', rect(20, 20, 60, 60))]
  const second = (extra: Partial<AnyOperation>, tools = TOOLS) => {
    const ops = [pocket('p1', 'a', 5), pocket('p2', 'a', 3, { startFrom: auto, ...extra })]
    return resolveStartZForOp(ops[1], ops, same, STOCK, tools).zMM
  }

  it('starts at the stock top when a negative allowance or a corner relief takes it into the wall', () => {
    expect(second({})).toBe(-5)
    expect(second({ allowanceMM: 0.5 } as Partial<AnyOperation>)).toBe(-5)
    expect(second({ allowanceMM: -1 } as Partial<AnyOperation>)).toBe(0)
    for (const cornerRelief of ['dogbone', 'minimal', 'tbone']) expect(second({ cornerRelief } as Partial<AnyOperation>)).toBe(0)
  })

  it('reaches as far as the bone of the tool that cuts the WALL, which the finishing tool is', () => {
    const op = (over: Partial<AnyOperation>) => pocket('p', 'a', 3, { cornerRelief: 'dogbone', ...over } as Partial<AnyOperation>)
    const margin = (over: Partial<AnyOperation>) => startInputForOp(op(over), same, [tool(), tool({ id: 'small', diameterMM: 2 })])!.cutMarginMM
    const bone = (r: number) => (r + 0.2) * (1 - Math.SQRT1_2)
    expect(margin({})).toBeCloseTo(bone(3), 3)
    expect(margin({ finishing: { toolId: 'small', clearToolId: 't' } } as Partial<AnyOperation>)).toBeCloseTo(bone(1), 3)
    expect(margin({ cornerRelief: 'tbone' } as Partial<AnyOperation>)).toBeCloseTo(3.2, 3)
    // Stock left on the wall holds the bone back; a negative allowance sends it further.
    expect(margin({ allowanceMM: 0.5 } as Partial<AnyOperation>)).toBeCloseTo(bone(3) - 0.5, 3)
    expect(margin({ allowanceMM: -1 } as Partial<AnyOperation>)).toBeCloseTo(bone(3) + 1, 3)
  })

  it('stays on the floor when the bones fall inside it, or the shape has no corner to relieve', () => {
    const paths = [...same, path('in', rect(25, 25, 50, 50)), path('round', circle(50, 50, 30))]
    const on = (id: string, under: string) => {
      const ops = [pocket('p1', under, 5), pocket('p2', id, 3, { startFrom: auto, cornerRelief: 'dogbone' } as Partial<AnyOperation>)]
      return resolveStartZForOp(ops[1], ops, paths, STOCK, TOOLS).zMM
    }
    expect(on('in', 'a')).toBe(-5)
    expect(on('round', 'round')).toBe(-5)
  })

  it('goes for an inside profile\'s corner relief too', () => {
    const profile = (extra: object) => ({
      id: 'pr', name: 'Profile', type: 'profile', toolId: 't', status: 'done', segments: [], color: '#00f', visible: true,
      pathId: 'a', side: 'inside', depthMM: 3, stepDownMM: 1, direction: 'climb', rampIn: false, startFrom: auto, ...extra,
    } as AnyOperation)
    const start = (extra: object) => { const pr = profile(extra); return resolveStartZForOp(pr, [pocket('p1', 'a', 5), pr], same, STOCK, TOOLS).zMM }
    expect(start({})).toBe(-5)
    expect(start({ cornerRelief: 'dogbone' })).toBe(0)
  })

  it('is asked with the form’s margin while an edit is not applied yet, not answered with the saved one', () => {
    const ops = [pocket('p1', 'a', 5), pocket('p2', 'a', 3, { startFrom: auto })]
    const ask = (cutMarginMM: number) => resolveStartZ({ startFrom: auto, footprintD: same[0].d, cutMarginMM, opId: 'p2' }, ops, same, STOCK, TOOLS).zMM
    expect([ask(0), ask(1)]).toEqual([-5, 0])
  })

  it('puts its floor where it really cut from, for whatever stands on that', () => {
    const paths = [...same, path('in', rect(40, 40, 10, 10))]
    const third = (cornerRelief: string, tools = TOOLS) => {
      const ops = [pocket('p1', 'a', 5), pocket('p2', 'a', 3, { startFrom: auto, cornerRelief } as Partial<AnyOperation>), pocket('p3', 'in', 1, { startFrom: auto })]
      return resolveStartZForOp(ops[2], ops, paths, STOCK, tools).zMM
    }
    // Without the bones the second starts on the first's floor; with them, at the stock top —
    // so the deepest thing cut is still the first's 5 mm. Asked in turn: the memo must see it.
    expect([third('none'), third('dogbone'), third('none')]).toEqual([-8, -5, -8])
  })
})

describe('a pocket no deeper than the stock left on its floor', () => {
  const finishing = { toolId: 't', clearToolId: 't', wallStockMM: 0.3, floor: true, floorStockMM: 0.5 }
  const paths = [path('a', rect(20, 20, 60, 60)), path('in', rect(40, 40, 10, 10))]

  it('leaves its clearing half nothing to do, never a depth below zero', () => {
    const depth = (depthMM: number, f: object = {}) => clearingDepthMM({ depthMM, finishing: { ...finishing, ...f } } as Parameters<typeof clearingDepthMM>[0])
    expect([depth(0.2), depth(0.5), depth(2)]).toEqual([0, 0, 1.5])
    expect(depth(0.2, { floor: false })).toBe(0.2)
    expect(depth(2, { floor: false, walls: false })).toBe(1.5)
  })

  it('reports the floor the finishing half cut, not one deeper', () => {
    const half = (id: string, extra: object) => pocket(id, 'a', 0.2, { batchId: 'b', finishing, startFrom: auto, ...extra } as Partial<AnyOperation>)
    const ops = [half('c', {}), half('f', { finishHalf: true }), pocket('n', 'in', 1, { startFrom: auto })]
    expect(resolveStartZForOp(ops[2], ops, paths, STOCK, TOOLS).zMM).toBe(-0.2)
    expect(listFlatFloorOps(ops, paths, STOCK, TOOLS, 'n').map((f) => f.opId)).toEqual(['f'])
    // …and on another pocket's floor, where a depth of nothing would still list as one.
    const under = [pocket('p1', 'a', 5), ...ops]
    expect(listFlatFloorOps(under, paths, STOCK, TOOLS, 'n').map((f) => [f.opId, f.zMM])).toEqual([['p1', -5], ['f', -5.2]])
  })
})

describe('a flute, which runs along a line', () => {
  // A 60° V-bit 8 mm across: 4 mm to its widest.
  const V = tool({ id: 'v', type: 'vbit', diameterMM: 8, vbitAngleDeg: 60 })
  const TWO = [tool(), V]
  const fluting = (pathId: string, extra: object = {}) => ({
    id: 'fl', name: 'Fluting', type: 'fluting', toolId: 'v', status: 'done', segments: [], color: '#0ff', visible: true,
    pathId, depthMM: 2, stepDownMM: 1, profile: [], smooth: true, startFrom: auto, ...extra,
  } as unknown as AnyOperation)
  const paths = [
    path('floor', rect(20, 20, 60, 60)),
    path('line', 'M 30 50 L 70 50'), path('bent', 'M 30 30 L 70 30 L 70 70'),
    path('near', 'M 22 50 L 70 50'), path('out', 'M 50 50 L 120 50'), path('ring', circle(50, 50, 15)), path('wide', circle(50, 50, 28)),
    path('two', 'M 30 40 L 70 40 M 30 100 L 70 100'),
  ]
  const start = (pathId: string, extra: object = {}, tools = TWO) => {
    const fl = fluting(pathId, extra)
    return resolveStartZForOp(fl, [pocket('p1', 'floor', 5), fl], paths, STOCK, tools).zMM
  }

  it('starts on the floor of the pocket it is drawn across — a straight line, a bent one or a ring', () => {
    expect([start('line'), start('bent'), start('ring')]).toEqual([-5, -5, -5])
  })

  it('starts at the stock top when the bit would reach the pocket\'s wall, or part of the line lies outside', () => {
    // 2 mm from the wall, and the bit is 4 mm to its widest.
    expect([start('near'), start('out'), start('wide'), start('two')]).toEqual([0, 0, 0, 0])
    // Judged by the bit: a slim one fits there.
    expect(start('near', {}, [tool(), { ...V, diameterMM: 3 }])).toBe(-5)
  })

  it('takes the floor it is told to, near the wall or not, and an older one still starts at the stock top', () => {
    expect(start('near', { startFrom: { mode: 'op', opId: 'p1' } })).toBe(-5)
    expect(start('line', { startFrom: undefined })).toBe(0)
  })

  it('covers the bit\'s width either side of the line and past its ends', () => {
    const b = getBBox(strokeFootprintD('M 30 50 L 70 50', V))!
    expect([b.minX, b.maxX, b.minY, b.maxY].map((v) => +v.toFixed(1))).toEqual([26, 74, 46, 54])
  })
})
