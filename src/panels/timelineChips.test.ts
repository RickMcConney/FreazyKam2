import { describe, it, expect } from 'vitest'
import { buildChips } from './TimelinePanel'
import type { ImportedPath } from '../store/pathsStore'
import type { AnyOperation } from '../store/toolpathStore'
import { Circle, Group, Link2 } from 'lucide-react'
import { generateShapeD } from '../shapes/shapeGenerators'
import { PATH_COLOR } from '../colors'

const path = (p: Partial<ImportedPath> & { id: string }): ImportedPath => ({
  name: p.id, d: 'M0,0 L1,0 L1,1 Z', visible: true, color: '#888', ...p,
})

const op = (id: string, name: string, extra: Partial<AnyOperation> = {}): AnyOperation => ({
  id, name, type: 'profile', toolId: 't1', pathId: 'p1', side: 'outside',
  depthMM: 5, stepDownMM: 2, direction: 'climb', rampIn: false,
  segments: [], status: 'done', visible: true, ...extra,
} as unknown as AnyOperation)

describe('the object strip', () => {
  it('gives one chip per loose path and one per operation', () => {
    const chips = buildChips([path({ id: 'a' }), path({ id: 'b' })], [op('o1', 'Profile')])
    expect(chips.map((c) => c.key)).toEqual(['a', 'b', 'o1'])
    expect(chips[2].family).toBe('op')
    expect(chips[2].opIds).toEqual(['o1'])
  })

  // The same complaint the shape groups answer, on the CAM side: profiling five
  // selected paths is one Generate click, and the forms already edit all five
  // through `batchOf`. Five chips said there were five things to go and change.
  it('collapses one Generate over several paths to ONE chip carrying every op', () => {
    const ops = ['o1', 'o2', 'o3'].map((id) => op(id, `Profile: ${id}`, { batchId: 'b1' }))
    const chips = buildChips([], ops)
    expect(chips).toHaveLength(1)
    expect(chips[0].label).toBe('Profile ×3')
    expect(chips[0].opIds).toEqual(['o1', 'o2', 'o3'])
  })

  it('counts a pocket cut with two tools once, and still carries both operations', () => {
    const half = (id: string, pathId: string, finishHalf?: true) => op(id, `${finishHalf ? 'Pocket Finish' : 'Pocket'}: ${pathId}`,
      { batchId: 'b1', type: 'pocket', pathId, finishing: {}, finishHalf } as never)
    const two = buildChips([], [half('c1', 'a'), half('c2', 'b'), half('f1', 'a', true), half('f2', 'b', true)])
    expect(two.map((c) => [c.label, c.opIds])).toEqual([['Pocket ×2', ['c1', 'c2', 'f1', 'f2']]])
    expect(buildChips([], [half('c1', 'a'), half('f1', 'a', true)]).map((c) => c.label)).toEqual(['Pocket: a'])
  })

  // Grouped exactly as batchOf groups: a chip that spanned two op types would
  // open a form on ops it cannot edit.
  it('never lets one chip span two operation types', () => {
    const chips = buildChips([], [
      op('o1', 'Profile: a', { batchId: 'b1' }),
      op('o2', 'Pocket: a', { batchId: 'b1', type: 'pocket' } as Partial<AnyOperation>),
    ])
    expect(chips.map((c) => c.opIds)).toEqual([['o1'], ['o2']])
  })

  // A batch of one is just that operation — its own name says which path it cuts,
  // which 'Profile ×1' would throw away.
  it('keeps a lone batched operation under its own name', () => {
    const chips = buildChips([], [op('o1', 'Profile: dog (1/4 EM)', { batchId: 'b1' })])
    expect(chips[0].label).toBe('Profile: dog (1/4 EM)')
  })

  // The whole point of the rewrite: a gear is one thing, not four.
  it('collapses a multi-part shape group to ONE chip carrying all its parts', () => {
    const parts = ['teeth', 'bore', 'spokes'].map((part) => path({
      id: `g-${part}`, groupId: 'grp', groupName: 'Gear', shapePart: part,
      shapeParams: { type: 'gear', cx: 0, cy: 0, module: 4, teeth: 24 } as never,
    }))
    const chips = buildChips(parts, [])
    expect(chips).toHaveLength(1)
    expect(chips[0].label).toBe('Gear')
    expect(chips[0].pathIds).toEqual(['g-teeth', 'g-bore', 'g-spokes'])
  })

  it('collapses an SVG import group to one chip named for the file', () => {
    const imported = ['1', '2', '3'].map((n) => path({ id: `i${n}`, groupId: 'svg', groupName: 'dog' }))
    const chips = buildChips(imported, [])
    expect(chips).toHaveLength(1)
    expect(chips[0].label).toBe('dog')
  })

  // A chip is a click target for editing, so it has to say WHICH path carries
  // the definition its form reopens — and a duplicate has no form.
  it('points a generated chip at the path carrying its definition', () => {
    const chips = buildChips([
      path({ id: 'src' }),
      path({ id: 'off', definition: { id: 'd1', kind: 'offset', sourceId: 'src', distanceMM: 5, cornerStyle: 'miter' } }),
      path({ id: 'dup', definition: { id: 'd2', kind: 'duplicate', sourceId: 'src', offsetMM: 5 } }),
    ], [])
    expect(chips.map((c) => c.editPathId)).toEqual([undefined, 'off', undefined])
    expect(chips[1].label).toBe('Offset')
  })

  // A copy reads as what it is a copy OF, the way a copied boolean still reads Boolean —
  // in its LABEL. Its icon is the link while it follows the original (below).
  it('labels a duplicated shape as that shape, not as a copy', () => {
    const shapeParams = { type: 'circle', cx: 0, cy: 0, r: 5 } as unknown as ImportedPath['shapeParams']
    const chips = buildChips([
      path({ id: 'src', name: 'Circle', shapeParams }),
      path({ id: 'dup', name: 'Circle copy', shapeParams, definition: { id: 'd2', kind: 'duplicate', sourceId: 'src', offsetMM: 5 } }),
    ], [])
    expect(chips[1].label).toBe(chips[0].label)
    expect(chips[1].Icon).toBe(Link2)
  })

  // One Apply of a pattern is ONE set of parameters to go back and change, so
  // the copies it made are one chip — the same reasoning as a batch of
  // operations. Copies from a DUPLICATE are not grouped: each is its own object
  // with no form behind it.
  it('collapses the paths one generator call made into one chip', () => {
    const params = { type: 'linear' as const, rows: 1, cols: 3, xSpacingMM: 10, ySpacingMM: 0 }
    const pat = (n: string) => path({ id: n, definition: { id: 'dp', kind: 'pattern' as const, sourceIds: ['src'], params } })
    const chips = buildChips([
      path({ id: 'src' }),
      pat('p1'), pat('p2'),
      path({ id: 'c1', definition: { id: 'dd', kind: 'duplicate', sourceId: 'src', offsetMM: 5 } }),
      path({ id: 'c2', definition: { id: 'dd', kind: 'duplicate', sourceId: 'src', offsetMM: 5 } }),
    ], [])
    // The ORIGINAL is one of the pattern — it used to be a chip of its own, and
    // the pattern's said ×2 for three things and selected only the copies.
    expect(chips.map((c) => c.key)).toEqual(['def:dp', 'c1', 'c2'])
    expect(chips[0].label).toBe('Pattern ×3')
    expect(chips[0].pathIds).toEqual(['src', 'p1', 'p2'])
    // A copy reopens the Pattern form; the original has no definition to reopen.
    expect(chips[0].editPathId).toBe('p1')
  })

  it('keeps an original that is a thing of its own on its own chip, and still on the pattern’s', () => {
    const params = { type: 'circular' as const, count: 3, radiusMM: 10, startAngleDeg: 0, endAngleDeg: 360, rotateItems: false }
    const pat = (n: string) => path({ id: n, definition: { id: 'dp', kind: 'pattern' as const, sourceIds: ['src'], params } })
    const chips = buildChips([path({ id: 'src', userGroups: ['g'] }), path({ id: 'other', userGroups: ['g'] }), pat('p1'), pat('p2')], [])
    expect(chips.map((c) => c.key)).toEqual(['ugroup:g', 'def:dp'])
    expect(chips[1].label).toBe('Pattern ×3')
    expect(chips[1].pathIds).toEqual(['src', 'p1', 'p2'])
  })

  it('gives the original’s tabs one chip, not one on each chip it is on', () => {
    const params = { type: 'circular' as const, count: 3, radiusMM: 10, startAngleDeg: 0, endAngleDeg: 360, rotateItems: false }
    const pat = (n: string) => path({ id: n, definition: { id: 'dp', kind: 'pattern' as const, sourceIds: ['src'], params } })
    const tabs = [{ id: 't1', pathId: 'src', t: 0.5, lengthMM: 5, heightMM: 2 }]
    // Grouped, so the original is on two chips — the group's and the pattern's.
    const chips = buildChips([path({ id: 'src', userGroups: ['g'] }), pat('p1'), pat('p2')], [], tabs)
    expect(chips.filter((c) => c.key.startsWith('tabs')).length).toBe(1)
    // …and a loose original's tabs come with the pattern it folded into.
    const loose = buildChips([path({ id: 'src' }), pat('p1'), pat('p2')], [], tabs)
    expect(loose.filter((c) => c.key.startsWith('tabs')).length).toBe(1)
  })

  // Thirty copies of a gear are thirty multi-part shapes, each with its own
  // groupId — which on its own would be thirty chips all reopening one fill.
  it('gives a fill ONE chip that reopens it, even when every copy is a multi-part shape', () => {
    const params = {
      count: 0, spacingMM: 3, marginMM: 3, rotationStepDeg: 90, packFrom: 'left' as const,
      useHoles: false, avoidOthers: true, copyToolpaths: true,
    }
    const fill = (id: string, groupId: string) =>
      path({ id, groupId, definition: { id: 'df', kind: 'fill' as const, sourceIds: ['teeth', 'bore'], params } })
    const chips = buildChips([
      path({ id: 'teeth', groupId: 'gear' }), path({ id: 'bore', groupId: 'gear' }),
      fill('t2', 'g2'), fill('b2', 'g2'), fill('t3', 'g3'), fill('b3', 'g3'),
    ], [])
    expect(chips.map((c) => c.key)).toEqual(['gear', 'def:df'])
    expect(chips[1].label).toBe('Nest ×3')
    expect(chips[1].pathIds).toEqual(['teeth', 'bore', 't2', 'b2', 't3', 'b3'])
    expect(chips[1].editPathId).toBe('t2')
  })

  it('does not give a fill\'s copies a tab chip each — the original keeps its own', () => {
    const params = {
      count: 0, spacingMM: 3, marginMM: 3, rotationStepDeg: 90, packFrom: 'left' as const,
      useHoles: false, avoidOthers: true, copyToolpaths: true,
    }
    const fill = (id: string) => path({ id, definition: { id: 'df', kind: 'fill' as const, sourceIds: ['src'], params } })
    const tab = (id: string, pathId: string) => ({ id, pathId, t: 0.5, lengthMM: 5, heightMM: 2 })
    const chips = buildChips([path({ id: 'src' }), fill('c2'), fill('c3')], [], [tab('a', 'src'), tab('b', 'c2'), tab('c', 'c3')])
    expect(chips.filter((c) => c.form === 'tabs').flatMap((c) => c.pathIds)).toEqual(['src'])
  })

  // A plate with text inside it is ONE part to the nest but two objects, and
  // counting objects called a fill of 6 "Nest ×11".
  it('counts a fill in PARTS, however many paths each part is made of', () => {
    const params = {
      count: 3, spacingMM: 3, marginMM: 3, rotationStepDeg: 90, packFrom: 'left' as const,
      useHoles: false, avoidOthers: true, copyToolpaths: true,
    }
    const fill = (id: string, copy: number) =>
      path({ id, definition: { id: 'df', kind: 'fill' as const, sourceIds: ['plate', 'text'], params, copy } })
    const chips = buildChips([
      path({ id: 'plate' }), path({ id: 'text', groupId: 'tg' }),
      fill('plate2', 2), path({ ...fill('text2', 2), groupId: 'tg2' }),
      fill('plate3', 3), path({ ...fill('text3', 3), groupId: 'tg3' }),
    ], [])
    expect(chips.find((c) => c.key === 'def:df')!.label).toBe('Nest ×3')
  })

  // A group is ONE thing — that is what grouping it meant — so it is one chip,
  // and its members' own chips come back when it is ungrouped.
  it('collapses a user group to one chip standing for every member', () => {
    const chips = buildChips([
      path({ id: 'a', userGroups: ['g1'] }),
      path({ id: 'loose' }),
      path({ id: 'b', userGroups: ['g1', 'inner'] }),
    ], [])
    expect(chips.map((c) => c.key)).toEqual(['ugroup:g1', 'loose'])
    expect(chips[0].label).toBe('Group ×2')
    expect(chips[0].pathIds).toEqual(['a', 'b'])
  })

  // Tabs and corner treatments are the two things with parameters that had no
  // chip. Both belong TO a path, so they follow it rather than sitting loose.
  it('puts a tabs chip straight after the path it holds', () => {
    const chips = buildChips([path({ id: 'a' }), path({ id: 'b' })], [], [
      { id: 't1', pathId: 'b', t: 0.1, lengthMM: 6, heightMM: 2 },
      { id: 't2', pathId: 'b', t: 0.6, lengthMM: 6, heightMM: 2 },
    ])
    expect(chips.map((c) => c.key)).toEqual(['a', 'b', 'tabs:b'])
    expect(chips[2].label).toBe('Tabs ×2')
    expect(chips[2].form).toBe('tabs')
    expect(chips[2].pathIds).toEqual(['b'])
  })

  // One Apply over a selection is one decision, as one Generate is.
  it('draws ONE chip for tabs one click put on several paths, after the first of them', () => {
    const tab = (id: string, pathId: string, batchId?: string) => ({ id, pathId, t: 0.5, lengthMM: 5, heightMM: 2, batchId })
    const chips = buildChips([path({ id: 'a' }), path({ id: 'b' }), path({ id: 'c' }), path({ id: 'd' })], [], [
      tab('1', 'b', 'tb'), tab('2', 'b', 'tb'), tab('3', 'c', 'tb'), tab('4', 'c', 'tb'), tab('5', 'd'),
    ])
    expect(chips.map((c) => c.key)).toEqual(['a', 'b', 'tabs:tb', 'c', 'd', 'tabs:d'])
    const batch = chips.find((c) => c.key === 'tabs:tb')!
    expect(batch.label).toBe('Tabs on 2 paths')
    expect(batch.pathIds).toEqual(['b', 'c'])
    expect(batch.form).toBe('tabs')
  })

  it('gives the sheet\'s holding strips one chip, selecting the parts they were placed through', () => {
    const bridges = { lines: [{ x1: 5, y1: 0, x2: 5, y2: 10 }, { x1: 0, y1: 5, x2: 10, y2: 5 }], widthMM: 5, heightMM: 2, pathIds: ['a', 'gone'] }
    const chips = buildChips([path({ id: 'a' })], [], [], [], 'mm', { bridges })
    const chip = chips.find((c) => c.key === 'job:bridges')!
    expect(chip.label).toBe('Strips \u00d72')
    expect(chip.pathIds).toEqual(['a'])
    expect(chip.form).toBe('tabs')
  })

  it('goes back to a chip of its own for a batch left with one path', () => {
    // The others were re-tabbed on their own, which takes them out of the batch.
    const chips = buildChips([path({ id: 'a' })], [], [{ id: '1', pathId: 'a', t: 0.5, lengthMM: 5, heightMM: 2, batchId: 'tb' }])
    expect(chips.map((c) => c.key)).toEqual(['a', 'tabs:a'])
  })

  it('gives a corner-treated path a Corners chip', () => {
    const chips = buildChips([path({
      id: 'a',
      corners: { baseD: 'M0,0 L9,0 L9,9 Z', treatments: [[0, { type: 'chamfer', radiusMM: 2 }]] },
    })], [])
    expect(chips.map((c) => c.key)).toEqual(['a', 'corners:a'])
    expect(chips[1].label).toBe('Corner')
    expect(chips[1].form).toBe('nodeedit')
  })

  // The Corners button is PATH_COLOR — a treatment leaves an ordinary path — and its
  // chip wore the attached family's purple, which matched nothing on the canvas.
  it('tints a Corners chip with the path colour its button wears', () => {
    const chips = buildChips([path({
      id: 'a', corners: { baseD: 'M0,0 L9,0 L9,9 Z', treatments: [[0, { type: 'chamfer', radiusMM: 2 }]] },
    })], [])
    expect(chips[1].color).toBe(PATH_COLOR)
  })

  // Duplicate copies the corner recipe, and a linked copy follows the original's — so
  // the treatment is the ORIGINAL's to edit, and one chip per copy misread as many.
  it('gives a linked copy no Corners chip of its own, and an unlinked one its own back', () => {
    const corners = { baseD: 'M0,0 L9,0 L9,9 Z', treatments: [[0, { type: 'chamfer' as const, radiusMM: 2 }]] as [number, { type: 'chamfer'; radiusMM: number }][] }
    const moved = { baseD: 'M20,0 L29,0 L29,9 Z', treatments: corners.treatments }
    const orig = path({ id: 'o', d: 'M0,0 L9,0 L9,9 Z', corners })
    const linked = path({ id: 'c1', d: 'M20,0 L29,0 L29,9 Z', corners: moved, copyOf: { sourceId: 'o' } })
    const loose = path({ id: 'c2', d: 'M40,0 L49,0 L49,9 Z', corners: moved, copyOf: { sourceId: 'o', unlinked: true } })
    const keys = buildChips([orig, linked, loose], []).map((c) => c.key)
    expect(keys.filter((k) => k.startsWith('corners:'))).toEqual(['corners:o', 'corners:c2'])
  })

  // An emptied recipe is not a treatment — the chip has to go with it, or
  // deleting the corners would leave a chip standing for nothing.
  it('gives no Corners chip once the treatments are gone', () => {
    const chips = buildChips([path({ id: 'a', corners: { baseD: 'M0,0 L9,0 Z', treatments: [] } })], [])
    expect(chips.map((c) => c.key)).toEqual(['a'])
  })

  it('gives a clock its own chip before its parts, once', () => {
    const wheels = ['great', 'second'].map((w) => path({
      id: `w-${w}`, groupId: `grp-${w}`, groupName: w, clockId: 'clk', clockPart: w,
    }))
    const chips = buildChips(wheels, [])
    expect(chips.map((c) => c.key)).toEqual(['clock:clk', 'grp-great', 'grp-second'])
    expect(chips[0].clockId).toBe('clk')
    // The clock chip stands for no paths of its own — its wheels keep theirs.
    expect(chips[0].pathIds).toEqual([])
  })

  // An edit must CHANGE a chip, never add one: that is the whole complaint the
  // rewrite answers, and it holds because the chip key is the object's identity.
  it('keeps the same chip keys when a path is edited or moved', () => {
    const before = [path({ id: 'a' }), path({ id: 'b' })]
    const after = [
      { ...before[0], d: 'M9,9 L10,9 Z' },
      { ...before[1], placement: [{ kind: 'translate' as const, dx: 5, dy: 5 }] },
    ]
    expect(buildChips(after, []).map((c) => c.key)).toEqual(buildChips(before, []).map((c) => c.key))
  })
})

describe("a double-sided or tiled job's chip", () => {
  const tiling = { axis: 'x', maxTravelMM: 200, seamsMM: [150, 300, 450], pin1DiaMM: 8, pin2DiaMM: 10, pinFromStartMM: 20, pin1MM: 20, pin2MM: 20, spoilDepthMM: 8, pinPathIds: ['t1', 't2'] } as const
  const pins = [path({ id: 't1', name: 'Tile Pins 1', registration: 'tile-pins' }), path({ id: 't2', name: 'Tile Pins 2', registration: 'tile-pins' })]
  const drills = [op('d1', 'Tile Pins 1', { type: 'drill', pathId: 't1', batchId: 'b' } as never), op('d2', 'Tile Pins 2', { type: 'drill', pathId: 't2', batchId: 'b' } as never)]

  it('comes first, opens the job’s form, and stands for its holes — which get no chip of their own', () => {
    const chips = buildChips([path({ id: 'part' }), ...pins], [], [], [], 'mm', { tiling: tiling as never })
    expect(chips[0]).toMatchObject({ label: 'Tiling \u00d74', form: 'tiling', pathIds: ['t1', 't2'] })
    expect(chips.map((c) => c.key)).toEqual(['job:tiling', 'part'])
  })

  it('takes the drilling of its holes too, leaving every other operation its own chip', () => {
    const chips = buildChips([path({ id: 'p1' }), ...pins], [...drills, op('cut', 'Profile')], [], [], 'mm', { tiling: tiling as never })
    expect(chips.filter((c) => c.opIds).map((c) => c.opIds)).toEqual([['cut']])
  })

  it('for a double-sided job takes its dowel holes', () => {
    const holes = path({ id: 'dh', name: 'Dowel Holes', registration: 'dowel' })
    const chips = buildChips([path({ id: 'part' }), holes], [], [], [], 'mm', { doubleSided: { flip: 'left-right', dowelPathId: 'dh' } as never })
    expect(chips[0]).toMatchObject({ key: 'job:doublesided', form: 'doublesided', pathIds: ['dh'] })
    expect(chips.map((c) => c.key)).toEqual(['job:doublesided', 'part'])
  })
})

// A plain nest only moves parts, so nothing it made could carry a chip — and with no chip
// its settings could never be reopened. They ride on the parts (ImportedPath.nest) instead.
describe('the strip gives a nest a chip to reopen it from', () => {
  const stamp = (id: string) => ({ id, spacingMM: 3, marginMM: 3, rotationStepDeg: 90, packFrom: 'left' as const, useHoles: false, avoidOthers: true, multiSheet: true })

  // At the head of the strip, as the holding strips' chip is: between two parts it read as
  // something done to the part before it.
  it('draws ONE Nest chip for every part one nest arranged, ahead of all the parts', () => {
    const chips = buildChips([path({ id: 'c' }), path({ id: 'a', nest: stamp('n1') }), path({ id: 'b', nest: stamp('n1') })], [])
    expect(chips.map((c) => c.key)).toEqual(['nest:n1', 'c', 'a', 'b'])
    const nest = chips[0]
    expect(nest).toMatchObject({ label: 'Nest ×2', family: 'attached', form: 'nest', nestId: 'n1', pathIds: ['a', 'b'] })
  })

  it('draws a chip per nest when two sets of parts were nested separately', () => {
    const chips = buildChips([path({ id: 'a', nest: stamp('n1') }), path({ id: 'b', nest: stamp('n2') })], [])
    expect(chips.filter((c) => c.form === 'nest').map((c) => [c.nestId, c.pathIds])).toEqual([['n1', ['a']], ['n2', ['b']]])
  })
})

// The strip labels a path by WHAT it is — "Rectangle", "Offset" — which is right until the
// user has said what it is CALLED (the Paths list's rename).
describe('the strip uses a name the user typed', () => {
  const rectParams = { type: 'rect' } as unknown as ImportedPath['shapeParams']

  it('shows a renamed shape by its name, and one never renamed by its kind', () => {
    const chips = buildChips([
      path({ id: 'a', name: 'Side panel', nameIsCustom: true, shapeParams: rectParams }),
      path({ id: 'b', name: 'Rectangle 2', shapeParams: rectParams }),
    ], [])
    expect(chips[0].label).toBe('Side panel')
    expect(chips[1].label).not.toBe('Rectangle 2')
  })

  it('shows a renamed generated path by its name', () => {
    const definition = { id: 'd1', kind: 'offset', sourceId: 'x', distanceMM: 2, cornerStyle: 'round' } as ImportedPath['definition']
    const chips = buildChips([path({ id: 'a', name: 'Inner lip', nameIsCustom: true, definition })], [])
    expect(chips[0].label).toBe('Inner lip')
  })

  it('shows a renamed user group by its name, and an unnamed one as Group ×N', () => {
    const chips = buildChips([
      path({ id: 'a', userGroups: ['g'], groupLabels: { g: 'Legs' } }), path({ id: 'b', userGroups: ['g'], groupLabels: { g: 'Legs' } }),
      path({ id: 'c', userGroups: ['h'] }), path({ id: 'd', userGroups: ['h'] }),
    ], [])
    expect(chips.map((c) => c.label)).toEqual(['Legs', 'Group \u00d72'])
  })
})

describe('the strip gives each Weld one chip', () => {
  it('every shape one weld made is on ONE chip, and the next weld gets its own', () => {
    const chips = buildChips([
      path({ id: 'a', weldBatch: 'w1' }), path({ id: 'b', weldBatch: 'w1' }), path({ id: 'other' }),
      path({ id: 'c', weldBatch: 'w2', name: 'Weld' }),
    ], [])
    expect(chips.map((c) => c.label)).toEqual(['Weld ×2', expect.anything(), 'Weld'])
    expect(chips[0].pathIds).toEqual(['a', 'b'])
  })

  it('a welded shape since grouped is on the group\'s chip, not both', () => {
    const chips = buildChips([
      path({ id: 'a', weldBatch: 'w1' }), path({ id: 'b', weldBatch: 'w1' }),
      path({ id: 'c', weldBatch: 'w1', userGroups: ['g'] }), path({ id: 'd', userGroups: ['g'] }),
    ], [])
    expect(chips.map((c) => c.pathIds)).toEqual([['a', 'b'], ['c', 'd']])
  })
})

describe('the strip gives each Duplicate click one chip', () => {
  it('a click that copied three shapes is ONE chip carrying all three', () => {
    const chips = buildChips([
      path({ id: 'a' }), path({ id: 'b' }), path({ id: 'c' }),
      path({ id: 'a2', copyBatch: 'k1' }), path({ id: 'b2', copyBatch: 'k1' }), path({ id: 'c2', copyBatch: 'k1' }),
    ], [])
    expect(chips.map((c) => c.key)).toEqual(['a', 'b', 'c', 'copy:k1'])
    expect(chips[3].label).toBe('Copy ×3')
    expect(chips[3].pathIds).toEqual(['a2', 'b2', 'c2'])
  })

  it('two clicks are two chips', () => {
    const chips = buildChips([
      path({ id: 'a1', copyBatch: 'k1' }), path({ id: 'b1', copyBatch: 'k1' }),
      path({ id: 'a2', copyBatch: 'k2' }), path({ id: 'b2', copyBatch: 'k2' }),
    ], [])
    expect(chips.map((c) => c.key)).toEqual(['copy:k1', 'copy:k2'])
  })

  it('a click that copied ONE thing keeps that thing\'s own chip — a gear\'s parts are one thing', () => {
    const chips = buildChips([
      path({ id: 't', groupId: 'g', shapePart: 'teeth', copyBatch: 'k1' }),
      path({ id: 'b', groupId: 'g', shapePart: 'bore', copyBatch: 'k1' }),
    ], [])
    expect(chips.map((c) => c.key)).toEqual(['g'])
  })

  it('hidden operands copied along with a boolean do not count as things copied', () => {
    const chips = buildChips([
      path({ id: 'op1', hidden: true, copyBatch: 'k1' }), path({ id: 'op2', hidden: true, copyBatch: 'k1' }),
      path({ id: 'res', copyBatch: 'k1' }),
    ], [])
    expect(chips.some((c) => c.key === 'copy:k1')).toBe(false)
  })

  it('a duplicated boolean is ONE chip — its hidden operand copies have none of their own', () => {
    const chips = buildChips([
      path({ id: 'op1', hidden: true, copyBatch: 'k1' }), path({ id: 'op2', hidden: true, copyBatch: 'k1' }),
      path({ id: 'res', copyBatch: 'k1' }),
    ], [])
    expect(chips.map((c) => c.key)).toEqual(['res'])
    expect(chips[0].pathIds).toEqual(['res'])
  })

  it('deleting a duplicated boolean\'s chip takes its hidden operand copies with it', () => {
    const chips = buildChips([
      path({ id: 'op1', hidden: true, copyBatch: 'k1' }), path({ id: 'op2', hidden: true, copyBatch: 'k1' }),
      path({ id: 'res', copyBatch: 'k1' }),
    ], [])
    expect(chips[0].deleteIds?.slice().sort()).toEqual(['op1', 'op2', 'res'])
  })

  it('the ORIGINAL boolean\'s hidden operands keep their chips — the user drew them', () => {
    const chips = buildChips([path({ id: 'op1', hidden: true }), path({ id: 'op2', hidden: true }), path({ id: 'res' })], [])
    expect(chips.map((c) => c.key)).toEqual(['op1', 'op2', 'res'])
    expect(chips.every((c) => c.deleteIds === undefined)).toBe(true)
  })
})

describe('a linked copy’s chip', () => {
  const circ = (id: string, cx: number, radius: number, extra: Partial<ImportedPath> = {}) => {
    const shapeParams = { type: 'circle' as const, cx, cy: 0, radius }
    return path({ id, d: generateShapeD(shapeParams), shapeParams, ...extra })
  }
  const chipOf = (chips: ReturnType<typeof buildChips>, id: string) => chips.find((c) => c.pathIds.includes(id))!

  it('wears the link icon while it follows its original, and keeps its own name', () => {
    const chips = buildChips([circ('o', 0, 3), circ('c', 40, 3, { copyOf: { sourceId: 'o' } })], [])
    expect(chipOf(chips, 'o').Icon).toBe(Circle)
    expect(chipOf(chips, 'c').Icon).toBe(Link2)
    expect(chipOf(chips, 'c').label).toBe('Circle')
    expect(chipOf(chips, 'c').title).toContain('linked to o')
  })

  it('gets its shape’s icon back once unlinked, or once it no longer matches', () => {
    const unl = buildChips([circ('o', 0, 3), circ('c', 40, 3, { copyOf: { sourceId: 'o', unlinked: true } })], [])
    expect(chipOf(unl, 'c').Icon).toBe(Circle)
    const differs = buildChips([circ('o', 0, 3), circ('c', 40, 5, { copyOf: { sourceId: 'o' } })], [])
    expect(chipOf(differs, 'c').Icon).toBe(Circle)
  })

  it('is not a copy when only part of the chip is', () => {
    const chips = buildChips([
      circ('o', 0, 3),
      circ('c', 40, 3, { copyOf: { sourceId: 'o' }, userGroups: ['g'] }),
      circ('loose', 80, 3, { userGroups: ['g'] }),
    ], [])
    expect(chipOf(chips, 'c').Icon).toBe(Group)
  })
})
