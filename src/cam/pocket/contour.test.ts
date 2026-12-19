import { describe, it, expect } from 'vitest'
import { dropCoveredSpecks } from './contour'
import { generateFlatVCarve } from '../inlay'
import { CURVED_REGION_D, LETTER_V_D } from '../vcarveSpurs.fixture'
import type { Pt2 } from '../pathFlattener'
import type { Tool } from '../../store/toolStore'

const EM: Tool = { id: 'em', name: '1/8 EM', type: 'endmill', diameterMM: 3.175, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 25 }
const VB: Tool = { id: 'vb', name: '90 V', type: 'vbit', diameterMM: 6.35, fluteCount: 2, rpm: 18000, xyFeedMmMin: 1000, zFeedMmMin: 300, maxDepthMM: 5, vbitAngleDeg: 90 }
const R = EM.diameterMM / 2

/** An equilateral triangle about the origin whose sides stand `inradius` from it. */
const tri = (inradius: number): Pt2[] => [90, 210, 330].map((deg) => {
  const a = (deg * Math.PI) / 180
  return [2 * inradius * Math.cos(a), 2 * inradius * Math.sin(a)]
})

describe('a contour pocket does not plunge for a speck the next ring clears', () => {
  it('leaves out a speck within the tool\'s reach of the ring around it', () => {
    const outer = tri(1.1)
    expect(dropCoveredSpecks([tri(0.15), outer], [tri(2.05)], R)).toEqual([outer])
  })

  it('keeps a speck whose middle the next ring cannot reach — a stepover over half the tool', () => {
    const rings = [tri(0.15), tri(2.7)]
    expect(dropCoveredSpecks(rings, [tri(5.2)], R)).toEqual(rings)
  })

  it('keeps a ring longer than the tool is wide, covered or not: it opens the middle', () => {
    const rings = [tri(0.4), tri(1.3)]
    expect(dropCoveredSpecks(rings, [tri(2.2)], R)).toEqual(rings)
  })

  it('every entry into a logo\'s floor starts a cut longer than the tool is wide', async () => {
    const segs = await generateFlatVCarve(CURVED_REGION_D, EM, VB,
      { angleDeg: 90, maxDepthMM: 1, islandDs: [], stepDownMM: 1.5, stepoverPercent: 30, rampIn: false, safeHeightMM: 6, floorStrategy: 'contour' }, 'endmill')
    const cuts: number[] = []
    for (let i = 1; i < segs.length; i++) {
      const a = segs[i - 1], b = segs[i]
      if (b.rapid) continue
      if (a.rapid) cuts.push(0)
      cuts[cuts.length - 1] += Math.hypot(b.x - a.x, b.y - a.y)
    }
    expect(cuts.length).toBeGreaterThan(0)
    expect(Math.min(...cuts)).toBeGreaterThan(EM.diameterMM)
  })
})

const liftsAt = (segs: { z: number; rapid: boolean }[], safeZ: number) =>
  segs.filter((s, i) => i > 0 && s.rapid && s.z >= safeZ - 1e-9 && segs[i - 1].z < 0).length

describe('a contour pocket goes from ring to ring without lifting where it can', () => {
  it('cuts back the lead onto the next ring rather than lift: the move to the moved entry left the stroke', async () => {
    // The flat-bottomed V-carve's 1/8" clearing of a logo's V, at the user's settings: it rose to
    // safe height and ramped back down a millimetre away, once at each of its two depths.
    const VB60: Tool = { ...VB, vbitAngleDeg: 60 }
    const segs = await generateFlatVCarve(LETTER_V_D, EM, VB60, {
      angleDeg: 60, maxDepthMM: 2.5, islandDs: [], stepDownMM: 1.5875, stepoverPercent: 40, rampIn: true,
      safeHeightMM: 6, vFloorStepMM: 0.95, floorStrategy: 'contour',
    }, 'endmill')
    // One lift: the retract at the end.
    expect(liftsAt(segs, 6)).toBe(1)
  })
})
