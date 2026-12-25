// What follows the cursor before a click: the shape that would land, and what it snaps to.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
vi.mock('../cam/regenerate')
import { usePathsStore, type ImportedPath } from '../store/pathsStore'
import { useToolpathStore } from '../store/toolpathStore'
import { useWorkpieceStore } from '../store/workpieceStore'
import { useUIStore } from '../store/uiStore'
import { placementSnapTargets } from './placementSnap'
import { originShape } from './layers/ShapeHoverPreview'
import { fontsVersion, isFontLoaded, loadFont, onFontsLanded } from '../shapes/textGenerator'

describe('what a shape or a stamp snaps to', () => {
  beforeEach(() => {
    usePathsStore.setState({ paths: [{ id: 'a', name: 'a', d: 'M 10 10 L 30 10 L 30 20 L 10 20 Z', visible: true, color: '#fff' } as ImportedPath] })
    useWorkpieceStore.setState({ widthMM: 100, heightMM: 80, doubleSided: null })
    useToolpathStore.setState({ operations: [] })
  })
  afterEach(() => useWorkpieceStore.setState({ doubleSided: null }))

  it('takes in the other side of the board as soon as the job is double-sided, and drops it again', () => {
    const boxes = () => placementSnapTargets().boxes.length
    const one = boxes()
    useWorkpieceStore.setState({ doubleSided: { flip: 'left-right' } as never })
    expect(boxes()).toBe(one * 2)
    useWorkpieceStore.setState({ doubleSided: null })
    expect(boxes()).toBe(one)
  })

  it('is worked out once while nothing it depends on changes', () => {
    expect(placementSnapTargets()).toBe(placementSnapTargets())
  })
})

describe('the text that would be placed, before its font has arrived', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('appears when the font does, with no setting changed, and says so to whoever is drawing it', async () => {
    vi.stubGlobal('fetch', async (u: string) => new Response(readFileSync(join(__dirname, '..', '..', 'public', 'fonts', u.replace(/^.*fonts\//, '')))))
    const config = useUIStore.getState().shapeToolConfig, family = config.text.fontFamily
    expect(isFontLoaded(family)).toBe(false)
    expect(originShape('text', config)).toBeNull()
    const heard = vi.fn(), before = fontsVersion(), stop = onFontsLanded(heard)
    await loadFont(family)
    stop()
    expect(originShape('text', config)?.bbox.width).toBeGreaterThan(0)
    expect([heard.mock.calls.length, fontsVersion() - before]).toEqual([1, 1])
  })
})
