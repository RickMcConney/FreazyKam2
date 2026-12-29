import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
const regen = vi.hoisted(() => ({ regenerateAll: vi.fn(), regenerateEdited: vi.fn(), regenerateMany: vi.fn(), regenerateAffected: vi.fn(), regenerateAffectedMany: vi.fn() }))
vi.mock('../cam/regenerate', () => regen)
import { modelStands, setModelUp } from './modelUp'
import { installRotarySeat } from './rotarySeat'
import { bakePathsStep, usePathsStore, type ImportedPath } from './pathsStore'
import { useWorkpieceStore } from './workpieceStore'
import { useTimelineStore } from '../timeline/timelineStore'
import { DEFAULT_ROTARY } from '../cam/rotary'
import { getBBox, placedAngleDeg } from '../canvas/selectionUtils'
import { linkedOriginalOf } from '../tools/duplicateFollow'

const FLAT = { widthMM: 300, heightMM: 200, thicknessMM: 18, origin: 'bottom-left', zOrigin: 'top' } as const
// 20 × 12, standing 40 tall, laid on the work zero.
const stl = (id: string): ImportedPath => ({ id, name: id, visible: true, color: '#fff', d: 'M0,0 L20,0 L20,12 L0,12 Z', stlSrc: id, stlModelBounds: { minX: 0, minY: 0, minZ: 0, maxX: 20, maxY: 12, maxZ: 40 } })
const settle = async () => { vi.setSystemTime(Date.now() + 1000); await new Promise((r) => setTimeout(r, 0)); await Promise.resolve() }
const paths = () => usePathsStore.getState().paths
const a = () => paths()[0]
const box = (p = a()) => { const b = getBBox(p.d)!; return [b.minX, b.minY, b.width, b.height].map((v) => +v.toFixed(3) + 0) }
const height = (p = a()) => modelStands({ ...p, stlModelBounds: p.stlModelBounds! }).heightMM

let off = () => {}
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  useWorkpieceStore.setState({ ...FLAT, rotary: null, machineXDir: 'right', doubleSided: null, tiling: null, bridges: null })
  usePathsStore.getState().replacePaths([]); off = installRotarySeat()
  usePathsStore.getState().addPaths([stl('a')]); await settle()
})
afterEach(() => { off(); vi.useRealTimers() })

describe('standing a model another way up on a board', () => {
  it('gives the outline its new footprint, still on the work zero, and is one undo step', async () => {
    setModelUp('a', 'y+'); await settle()
    expect(box()).toEqual([0, 0, 20, 40])
    expect(height()).toBeCloseTo(12)
    setModelUp('a', 'x+'); await settle()
    expect(box()).toEqual([0, 0, 40, 12])
    useTimelineStore.getState().undo()
    expect(box()).toEqual([0, 0, 20, 40])
    expect(a().modelUp).toBe('y+')
    useTimelineStore.getState().undo()
    expect(box()).toEqual([0, 0, 20, 12])
    expect(a().modelUp).toBeUndefined()
  })
  it('stays in the corner the work zero is in', async () => {
    useWorkpieceStore.setState({ origin: 'top-right' })
    setModelUp('a', 'y+'); await settle()
    expect(box()).toEqual([0, -28, 20, 40])
  })
  it('keeps the size it was scaled to and the angle it was turned to', async () => {
    bakePathsStep(['a'], { kind: 'scale', sx: 1.5, sy: 1.5, ax: 0, ay: 0 }, 'scale'); await settle()
    bakePathsStep(['a'], { kind: 'rotate', angle: 90, cx: 0, cy: 0 }, 'rotate'); await settle()
    setModelUp('a', 'y+'); await settle()
    expect(box().slice(2)).toEqual([60, 30])
    expect(height()).toBeCloseTo(18)
    expect(placedAngleDeg(a().placement)).toBeCloseTo(90)
    setModelUp('a', 'z+'); await settle()
    expect(box().slice(2)).toEqual([18, 30])
  })
  it('turned over keeps its outline, and is still cut again', async () => {
    const d = a().d
    regen.regenerateAffectedMany.mockClear()
    setModelUp('a', 'z-'); await settle()
    expect(a()).toMatchObject({ d, modelUp: 'z-' })
    expect(regen.regenerateAffectedMany).toHaveBeenCalledWith(['a'], [])
  })
  it('comes back the same way up after a spell on a bar, where it is held by the bar\'s own setting', async () => {
    setModelUp('a', 'x+'); await settle()
    useWorkpieceStore.getState().setRotary({ ...DEFAULT_ROTARY, flat: { ...FLAT } }); await settle()
    expect(a().rotaryPlace).toMatchObject({ up: 'z+', scale: 1 })
    setModelUp('a', 'y+')
    expect(a().modelUp).toBe('x+')
    useWorkpieceStore.getState().setRotary(null); await settle()
    expect(a().modelUp).toBe('x+')
    expect(box().slice(2)).toEqual([40, 12])
  })
})

describe('a duplicate of a model', () => {
  beforeEach(async () => { usePathsStore.getState().duplicatePaths(['a'], { dx: 50, dy: 0 }); await settle() })
  it('is stood up, and turned over, with its original', async () => {
    setModelUp('a', 'y+'); await settle()
    expect(paths()[1].modelUp).toBe('y+')
    expect(box(paths()[1]).slice(2)).toEqual([20, 40])
    regen.regenerateAffectedMany.mockClear()
    setModelUp('a', 'y-'); await settle()
    expect(paths()[1].modelUp).toBe('y-')
    expect(regen.regenerateAffectedMany.mock.calls[0][0]).toEqual(['a', paths()[1].id])
  })
  it('is unlinked when it is turned over itself', async () => {
    const id = paths()[1].id
    setModelUp(id, 'z-'); await settle()
    expect(paths()[1].copyOf?.unlinked).toBe(true)
    expect(linkedOriginalOf(paths(), paths()[1])).toBeNull()
    setModelUp('a', 'y+'); await settle()
    expect(paths()[1].modelUp).toBe('z-')
  })
})
