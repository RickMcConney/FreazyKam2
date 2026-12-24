import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'

vi.mock('../cam/regenerate')

import type { ImportedPath } from '../importers/svgImporter'
import { selectedShapeOf, startShapeDefaultsSync } from './shapeDefaults'
import { usePathsStore } from '../store/pathsStore'
import { useUIStore } from '../store/uiStore'
import { runCommand } from '../mcp/commands'
import { DEFAULT_SHAPE_CONFIG, defaultsFromParams, shapeParamsFromConfig, type ShapeParams } from './shapeGenerators'

describe('defaultsFromParams — the last shape drawn is the default for the next of its type', () => {
  it('a drawn rectangle sets the default width and height but not its position', () => {
    const next = defaultsFromParams(DEFAULT_SHAPE_CONFIG, { type: 'rectangle', x: 12, y: 34, w: 80, h: 20 })
    expect(next.rectangle).toEqual({ w: 80, h: 20 })
  })

  it('leaves every other shape type\'s defaults alone', () => {
    const next = defaultsFromParams(DEFAULT_SHAPE_CONFIG, { type: 'circle', cx: 0, cy: 0, radius: 7 })
    expect(next.circle.radius).toBe(7)
    expect(next.rectangle).toBe(DEFAULT_SHAPE_CONFIG.rectangle)
    expect(next.gear).toBe(DEFAULT_SHAPE_CONFIG.gear)
  })

  it('a clock wheel\'s arbor pinion does not ride into the gear defaults', () => {
    const wheel = { ...shapeParamsFromConfig('gear', 5, 5, DEFAULT_SHAPE_CONFIG), teeth: 60, arborPins: 8, arborPinCircleDia: 20, arborPinDia: 2 } as ShapeParams
    const next = defaultsFromParams(DEFAULT_SHAPE_CONFIG, wheel)
    expect(next.gear.teeth).toBe(60)
    expect(next.gear).not.toHaveProperty('arborPins')
    expect(next.gear).not.toHaveProperty('cx')
  })

  it('lets go of a gear\'s pinned spoke and rim widths when the next gear\'s are automatic', () => {
    const gear = (over: object) => ({ ...shapeParamsFromConfig('gear', 0, 0, DEFAULT_SHAPE_CONFIG), ...over }) as ShapeParams
    const pinned = defaultsFromParams(DEFAULT_SHAPE_CONFIG, gear({ spokeWidth: 9, rimWidth: 7 }))
    expect(pinned.gear).toMatchObject({ spokeWidth: 9, rimWidth: 7 })
    const rimOnly = defaultsFromParams(pinned, gear({ spokeWidth: undefined, rimWidth: 7 }))
    expect([rimOnly.gear.spokeWidth, rimOnly.gear.rimWidth]).toEqual([undefined, 7])
    expect(defaultsFromParams(pinned, gear({})).gear).toEqual(DEFAULT_SHAPE_CONFIG.gear)
  })

  it('keeps a default an older shape has no figure for', () => {
    const { backRelief: _, ...older } = shapeParamsFromConfig('gear', 0, 0, DEFAULT_SHAPE_CONFIG) as Record<string, unknown>
    expect(defaultsFromParams(DEFAULT_SHAPE_CONFIG, older as unknown as ShapeParams).gear.backRelief).toBe(DEFAULT_SHAPE_CONFIG.gear.backRelief)
  })

  it('round-trips: a shape placed from the new defaults has the drawn shape\'s parameters', () => {
    const star: ShapeParams = { type: 'star', cx: 3, cy: 4, outerRadius: 30, innerRadius: 11, points: 7 }
    const next = defaultsFromParams(DEFAULT_SHAPE_CONFIG, star)
    expect(shapeParamsFromConfig('star', 3, 4, next)).toEqual(star)
  })
})

describe('selectedShapeOf — only a selection that is ONE shape sets the defaults', () => {
  const rect = (id: string, extra: Partial<ImportedPath> = {}): ImportedPath =>
    ({ id, name: id, d: 'M0 0 L1 0 L1 1 Z', visible: true, color: '#000', shapeParams: { type: 'rectangle', x: 0, y: 0, w: 1, h: 1 }, ...extra }) as ImportedPath
  it('a lone selected shape is the one', () => {
    const paths = [rect('a'), rect('b')]
    expect(selectedShapeOf(paths, ['b'])?.id).toBe('b')
  })
  it('two separate shapes selected set nothing', () => {
    expect(selectedShapeOf([rect('a'), rect('b')], ['a', 'b'])).toBeNull()
  })
  it('every part of one multi-part shape selected is that shape', () => {
    const paths = [rect('a', { groupId: 'g', shapePart: 'teeth' }), rect('b', { groupId: 'g', shapePart: 'bore' })]
    expect(selectedShapeOf(paths, ['a', 'b'])?.id).toBe('a')
  })
  it('a path with no shape parameters sets nothing', () => {
    expect(selectedShapeOf([rect('a', { shapeParams: undefined })], ['a'])).toBeNull()
  })
})

describe('a shape Claude draws or edits is not the user\'s default', () => {
  const rect = () => useUIStore.getState().shapeToolConfig.rectangle
  let stop: () => void
  beforeEach(() => {
    usePathsStore.setState({ paths: [], selectedIds: [] })
    useUIStore.setState({ shapeToolConfig: DEFAULT_SHAPE_CONFIG })
    stop = startShapeDefaultsSync()
  })
  afterEach(() => stop())

  it('leaves the defaults alone when it adds or edits one', async () => {
    await runCommand('add_shape', { type: 'rectangle', x: 0, y: 0, settings: { w: 200, h: 7 } })
    expect(rect()).toEqual(DEFAULT_SHAPE_CONFIG.rectangle)
    const [{ id }] = usePathsStore.getState().paths
    await runCommand('update_shape', { id, settings: { w: 90 } })
    expect(rect()).toEqual(DEFAULT_SHAPE_CONFIG.rectangle)
  })

  it('so a second one that says less gets the tool\'s defaults, not the first one\'s figures', async () => {
    await runCommand('add_shape', { type: 'rectangle', x: 0, y: 0, settings: { w: 200, h: 7 } })
    await runCommand('add_shape', { type: 'rectangle', x: 0, y: 0, settings: { h: 12 } })
    expect(usePathsStore.getState().paths[1].shapeParams).toMatchObject({ w: DEFAULT_SHAPE_CONFIG.rectangle.w, h: 12 })
  })

  it('does not take it up later, when something else changes', async () => {
    await runCommand('add_shape', { type: 'rectangle', x: 0, y: 0, settings: { w: 200, h: 7 } })
    usePathsStore.setState((s) => ({ paths: [...s.paths, { id: 'other', name: 'o', d: 'M0 0 L1 1', visible: true, color: '#000' }] }))
    expect(rect()).toEqual(DEFAULT_SHAPE_CONFIG.rectangle)
  })

  it('goes on following the user, a failed command or not', async () => {
    await runCommand('add_shape', { type: 'rectangle', x: 0, y: 0, settings: { w: 200, h: 7 } })
    await expect(runCommand('add_shape', { type: 'nonsense' })).rejects.toThrow()
    const [p] = usePathsStore.getState().paths
    usePathsStore.getState().updateShapeParams(p.id, { ...p.shapeParams!, w: 66 } as ShapeParams)
    expect(rect()).toEqual({ w: 66, h: 7 })
  })
})
